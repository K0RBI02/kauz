// Stands in for @powersync/tauri-plugin: the SQLite built into Node with the tables of the schema, but without syncing.
import type { Schema } from '@powersync/common';

type Row = Record<string, unknown>;
type Sqlite = { exec(sql: string): void; prepare(sql: string): { all(...args: unknown[]): Row[]; run(...args: unknown[]): unknown } };
const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (path: string) => Sqlite };

export class PowerSyncTauriDatabase {
  private sqlite = new DatabaseSync(':memory:');

  constructor({ schema }: { schema: Schema }) {
    for (const t of schema.tables) this.sqlite.exec(`CREATE TABLE ${t.name} (id TEXT PRIMARY KEY, ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')})`);
  }
  async getAll(sql: string, args: unknown[] = []) {
    return this.sqlite.prepare(sql).all(...args);
  }
  async getOptional(sql: string, args: unknown[] = []) {
    return (await this.getAll(sql, args))[0] ?? null;
  }
  async get(sql: string, args: unknown[] = []) {
    const row = await this.getOptional(sql, args);
    if (!row) throw new Error('no row');
    return row;
  }
  async execute(sql: string, args: unknown[] = []) {
    return this.sqlite.prepare(sql).run(...args);
  }
  async writeTransaction<T>(f: (tx: this) => Promise<T>) {
    this.sqlite.exec('BEGIN');
    try {
      const result = await f(this);
      this.sqlite.exec('COMMIT');
      return result;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw e;
    }
  }
}
