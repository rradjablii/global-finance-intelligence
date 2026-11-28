/** Minimal read-only .xlsx reader: ZIP central directory plus cell values. */
import { inflateRawSync } from "node:zlib";

function unzip(buf: Buffer): Map<string, () => string> {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not a ZIP file");
  let p = buf.readUInt32LE(end + 16);
  const files = new Map<string, () => string>();
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    files.set(name, () => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return (method === 8 ? inflateRawSync(data, { maxOutputLength: 200_000_000 }) : data).toString("utf8");
    });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

const decode = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+);/g, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(Number(e.slice(1))) : ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[e]);
const text = (xml: string) => decode([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(""));

/** Rows of the named sheet as { columnLetter: value }. */
export function readSheet(buffer: Buffer, sheetName: string): Record<string, string>[] {
  const files = unzip(buffer);
  const read = (n: string) => {
    const f = files.get(n);
    if (!f) throw new Error(`Workbook part missing: ${n}`);
    return f();
  };
  const sheet = [...read("xl/workbook.xml").matchAll(/<sheet [^>]*?name="([^"]*)"[^>]*?r:id="([^"]*)"/g)].find((m) => decode(m[1]).trim() === sheetName);
  if (!sheet) throw new Error(`Sheet not found: ${sheetName}`);
  const rel = [...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${sheet[2]}"`));
  const target = rel!.match(/Target="\/?(?:xl\/)?([^"]*)"/)![1];
  const shared = files.has("xl/sharedStrings.xml") ? [...read("xl/sharedStrings.xml").matchAll(/<si>(.*?)<\/si>/gs)].map((m) => text(m[1])) : [];
  return [...read(`xl/${target}`).matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((row) => {
    const out: Record<string, string> = {};
    for (const [, col, attrs, body] of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
      const v = body?.match(/<v>([^<]*)<\/v>/)?.[1];
      if (v !== undefined) out[col] = attrs.includes('t="s"') ? shared[Number(v)] : decode(v);
      else if (body?.includes("<is>")) out[col] = text(body);
    }
    return out;
  });
}
