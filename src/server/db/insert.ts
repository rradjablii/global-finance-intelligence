import type { Queryable } from "./client.ts";

/**
 * Batched parameterised insert. Table and column names come from code only,
 * never from user input. Returns the number of rows actually inserted.
 */
export async function insertMany(
  q: Queryable,
  table: string,
  rows: Record<string, unknown>[],
  onConflict = "ON CONFLICT DO NOTHING",
): Promise<number> {
  if (!rows.length) return 0;
  const cols = Object.keys(rows[0]);
  const size = Math.floor(5000 / cols.length);
  let n = 0;
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    const params: unknown[] = [];
    const values = chunk.map((r) => `(${cols.map((c) => `$${params.push(r[c] ?? null)}`).join(",")})`);
    const out = await q.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ${values.join(",")} ${onConflict} RETURNING 1 AS one`, params);
    n += out.length;
  }
  return n;
}
