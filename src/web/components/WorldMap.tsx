import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { feature } from "topojson-client";
import topology from "world-atlas/countries-50m.json";

maplibregl.setWorkerUrl(workerUrl);

export interface MapDatum { iso3: string; isoNumeric: string; name: string; lat: number; lon: number; color: string; text: string }

/** Offline choropleth: bundled Natural Earth shapes, no tile or font server. */
export default function WorldMap({ data, onSelect }: { data: MapDatum[]; onSelect: (iso3: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const latest = useRef({ data, onSelect });
  latest.current = { data, onSelect };
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const world: any = feature(topology as any, (topology as any).objects.countries);
    world.features = world.features.filter((f: any) => f.id !== "010");
    // Unwrap rings crossing the antimeridian so they do not smear across the map.
    for (const f of world.features) {
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const poly of polys)
        for (const ring of poly)
          for (let i = 1; i < ring.length; i++) {
            while (ring[i][0] - ring[i - 1][0] > 180) ring[i][0] -= 360;
            while (ring[i][0] - ring[i - 1][0] < -180) ring[i][0] += 360;
          }
    }
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: el.current!,
        style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#0a111e" } }] },
        center: [12, 28], zoom: 0.8, minZoom: 0.4, maxZoom: 5, attributionControl: false, dragRotate: false,
      });
    } catch {
      setError("The map needs WebGL, which is unavailable in this browser.");
      return;
    }
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
    m.on("load", () => {
      m.addSource("world", { type: "geojson", data: world });
      m.addLayer({ id: "fill", type: "fill", source: "world", paint: { "fill-color": "#18233a" } });
      m.addLayer({ id: "border", type: "line", source: "world", paint: { "line-color": "#0a111e", "line-width": 0.6 } });
      m.addSource("points", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "dots", type: "circle", source: "points", paint: { "circle-radius": 4, "circle-color": ["get", "color"], "circle-stroke-width": 1, "circle-stroke-color": "#e6ebf3" } });
      const find = (e: any) => {
        const f = e.features?.[0];
        return latest.current.data.find((d) => (f?.layer.id === "dots" ? d.iso3 === f.properties.iso3 : d.isoNumeric === f?.id?.toString().padStart(3, "0") || d.name === f?.properties?.name));
      };
      for (const layer of ["fill", "dots"]) {
        m.on("mousemove", layer, (e) => {
          const d = find(e);
          m.getCanvas().style.cursor = d ? "pointer" : "";
          if (!d) return void popup.remove();
          const box = document.createElement("div");
          box.textContent = `${d.name}: ${d.text}`;
          popup.setLngLat(e.lngLat).setDOMContent(box).addTo(m);
        });
        m.on("mouseleave", layer, () => popup.remove());
        m.on("click", layer, (e) => {
          const d = find(e);
          if (d) latest.current.onSelect(d.iso3);
        });
      }
      setReady(true);
    });
    return () => m.remove();
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const match: any[] = ["match", ["get", "name"]];
    // world-atlas names differ from ours in a few cases.
    const alias: Record<string, string> = { "United States": "United States of America", "Czech Republic": "Czechia", "Türkiye": "Turkey", "Hong Kong": "Hong Kong", "Russia": "Russia", "New Zealand": "New Zealand" };
    for (const d of data) match.push(alias[d.name] ?? d.name, d.color);
    m.setPaintProperty("fill", "fill-color", data.length ? ([...match, "#18233a"] as any) : "#18233a");
    (m.getSource("points") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: data.filter((d) => ["SGP", "HKG", "LUX", "BHR"].includes(d.iso3)).map((d) => ({ type: "Feature", properties: { iso3: d.iso3, color: d.color }, geometry: { type: "Point", coordinates: [d.lon, d.lat] } })),
    });
  }, [data, ready]);

  if (error) return <p className="p-6 text-muted">{error}</p>;
  return <div ref={el} className="h-[340px] w-full rounded" aria-label="World map; the same values are listed in the tables below" />;
}
