import { AppSchema, db } from '../lib/db';

export const add = (table: string, row: Record<string, unknown>) =>
  db.execute(
    `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row)
      .map(() => '?')
      .join(', ')})`,
    Object.values(row) as never[]
  );

export async function clear() {
  for (const t of AppSchema.tables) await db.execute(`DELETE FROM ${t.name}`);
}
