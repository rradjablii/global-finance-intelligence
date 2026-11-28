export type Fetch = typeof fetch;

export const today = () => new Date().toISOString().slice(0, 10);
export const endOfMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export async function get(f: Fetch, url: string, init: RequestInit = {}, timeout = 120_000): Promise<Response> {
  const headers = { "user-agent": "gfi-research-client", ...(init.headers as Record<string, string>) };
  for (let attempt = 1; ; attempt++) {
    let status = 0;
    try {
      const res = await f(url, { ...init, headers, signal: AbortSignal.timeout(timeout) });
      if (res.ok) return res;
      status = res.status;
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      // Client errors will not improve on retry. Report host only: query strings may carry API keys.
      if (attempt >= 3 || (status >= 400 && status < 500 && status !== 429))
        throw Object.assign(new Error(`Request to ${new URL(url).host} failed: ${(e as Error).message}`), { status });
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
}

export function csvLine(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cell); cell = ""; }
    else if (c !== "\r") cell += c;
  }
  out.push(cell);
  return out;
}
