import { Client } from "pg";

type PgResult = { rows: Record<string, unknown>[]; rowCount: number | null };
type PgClientLike = { query: (sql: string, values?: unknown[]) => Promise<PgResult> };

const BOOLEAN_COLUMNS = new Set([
  "is_active", "pricing_verified", "read", "is_backup", "is_saved", "is_default",
]);

/**
 * Translate the small D1 SQL subset used by the existing Worker into PostgreSQL.
 * Keep the route layer independent from the database driver during migration.
 */
export function translateD1Sql(input: string, values: unknown[] = []) {
  let sql = input.trim().replace(/;\s*$/, "");
  const ignoredInsert = /^INSERT\s+OR\s+IGNORE\s+INTO\s+/i.test(sql);
  sql = sql.replace(/^INSERT\s+OR\s+IGNORE\s+INTO\s+/i, "INSERT INTO ");

  // D1's positional placeholders are converted to node-postgres parameters.
  const placeholderIndexes: number[] = [];
  let index = 0;
  sql = sql.replace(/\?/g, () => {
    placeholderIndexes.push(++index);
    return "$" + index;
  });

  const params = [...values];
  const markBooleanParam = (column: string, placeholderOffset: number) => {
    if (!BOOLEAN_COLUMNS.has(column.toLowerCase())) return;
    const before = input.slice(0, placeholderOffset);
    const parameterIndex = (before.match(/\?/g) ?? []).length;
    if (parameterIndex < params.length && (params[parameterIndex] === 0 || params[parameterIndex] === 1)) {
      params[parameterIndex] = params[parameterIndex] === 1;
    }
  };

  // INSERT column/value pairs: translate numeric boolean bindings for PostgreSQL.
  const insert = input.match(/INSERT(?:\s+OR\s+IGNORE)?\s+INTO\s+[\w.]+\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i);
  if (insert) {
    const columns = insert[1].split(",").map((v) => v.trim().replace(/["`]/g, "").toLowerCase());
    const vals = insert[2].split(",");
    let offset = input.indexOf(insert[2]);
    vals.forEach((token, i) => {
      if (token.includes("?")) markBooleanParam(columns[i] ?? "", offset);
      offset += token.length + 1;
    });
  }

  // UPDATE assignments and boolean comparisons.
  const updateSet = input.match(/\bUPDATE\s+[\w.]+\s+SET\s+([\s\S]*?)(?:\s+WHERE\s+|$)/i);
  if (updateSet) {
    const setText = updateSet[1];
    const start = input.indexOf(setText);
    for (const match of setText.matchAll(/([a-z_][\w]*)\s*=\s*\?/gi)) {
      markBooleanParam(match[1], start + (match.index ?? 0) + match[0].lastIndexOf("?"));
    }
  }
  for (const column of BOOLEAN_COLUMNS) {
    const pattern = new RegExp("\\b" + column + "\\s*=\\s*([01])\\b", "gi");
    sql = sql.replace(pattern, (_m, bit) => column + " = " + (bit === "1" ? "TRUE" : "FALSE"));
  }

  if (ignoredInsert && !/\bON\s+CONFLICT\b/i.test(sql)) sql += " ON CONFLICT DO NOTHING";
  return { sql, params };
}

class PostgresPreparedStatement {
  private values: unknown[] = [];
  constructor(private readonly client: PgClientLike, private readonly sql: string) {}

  bind(...values: unknown[]) {
    this.values = values;
    return this;
  }

  async all<T = Record<string, unknown>>() {
    const translated = translateD1Sql(this.sql, this.values);
    const result = await this.client.query(translated.sql, translated.params);
    return { results: result.rows as T[], success: true, meta: { changes: result.rowCount ?? 0 } };
  }

  async first<T = Record<string, unknown>>(columnName?: string): Promise<T | null> {
    const { results } = await this.all<T>();
    const row = results[0] ?? null;
    if (row && columnName) return (row as Record<string, unknown>)[columnName] as T;
    return row;
  }

  async run() {
    const translated = translateD1Sql(this.sql, this.values);
    const result = await this.client.query(translated.sql, translated.params);
    return { success: true, meta: { changes: result.rowCount ?? 0 } };
  }

  toQuery() {
    return translateD1Sql(this.sql, this.values);
  }
}

export class PostgresD1Database {
  constructor(private readonly client: Client) {}

  prepare(sql: string) {
    return new PostgresPreparedStatement(this.client as unknown as PgClientLike, sql);
  }

  async batch(statements: PostgresPreparedStatement[]) {
    await this.client.query("BEGIN");
    try {
      const results = [];
      for (const statement of statements) {
        const query = statement.toQuery();
        const result = await this.client.query(query.sql, query.params);
        results.push({ success: true, results: result.rows, meta: { changes: result.rowCount ?? 0 } });
      }
      await this.client.query("COMMIT");
      return results;
    } catch (error) {
      await this.client.query("ROLLBACK");
      throw error;
    }
  }
}

export async function connectPostgres(connectionString: string) {
  const client = new Client({ connectionString });
  await client.connect();
  return { client, database: new PostgresD1Database(client) };
}
