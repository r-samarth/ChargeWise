import { Client } from "pg";

type PgResult = { rows: Record<string, unknown>[]; rowCount: number | null };
type PgClientLike = { query: (sql: string, values?: unknown[]) => Promise<PgResult> };

const BOOLEAN_COLUMNS = new Set([
  "is_active", "pricing_verified", "read", "is_backup", "is_saved", "is_default",
]);

function convertBooleanParams(sql: string, originalSql: string, params: unknown[]) {
  const mark = (column: string, offset: number) => {
    if (!BOOLEAN_COLUMNS.has(column.toLowerCase())) return;
    const ordinal = (originalSql.slice(0, offset).match(/\?/g) ?? []).length;
    if (ordinal < params.length && (params[ordinal] === 0 || params[ordinal] === 1)) {
      params[ordinal] = params[ordinal] === 1;
    }
  };

  const insert = originalSql.match(/INSERT(?:\s+OR\s+IGNORE)?\s+INTO\s+[\w.]+\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i);
  if (insert) {
    const columns = insert[1].split(",").map((v) => v.trim().replace(/["`]/g, "").toLowerCase());
    const values = insert[2].split(",");
    let offset = originalSql.indexOf(insert[2]);
    values.forEach((value, i) => {
      const column = columns[i] ?? "";
      if (value.includes("?")) mark(column, offset);
      else if (BOOLEAN_COLUMNS.has(column) && /^\s*[01]\s*$/.test(value)) {
        const start = sql.indexOf(value.trim(), offset);
        if (start >= 0) sql = sql.slice(0, start) + (value.trim() === "1" ? "TRUE" : "FALSE") + sql.slice(start + value.trim().length);
      }
      offset += value.length + 1;
    });
  }

  const update = originalSql.match(/\bUPDATE\s+[\w.]+\s+SET\s+([\s\S]*?)(?:\s+WHERE\s+|$)/i);
  if (update) {
    const start = originalSql.indexOf(update[1]);
    for (const match of update[1].matchAll(/([a-z_][\w]*)\s*=\s*\?/gi)) {
      mark(match[1], start + (match.index ?? 0) + match[0].lastIndexOf("?"));
    }
  }
  return sql;
}

/** Translate the D1 SQL subset used by the Worker to PostgreSQL parameters and booleans. */
export function translateD1Sql(input: string, values: unknown[] = []) {
  const originalSql = input.trim().replace(/;\s*$/, "");
  const ignoredInsert = /^INSERT\s+OR\s+IGNORE\s+INTO\s+/i.test(originalSql);
  let sql = originalSql.replace(/^INSERT\s+OR\s+IGNORE\s+INTO\s+/i, "INSERT INTO ");
  const params = [...values];
  sql = convertBooleanParams(sql, originalSql, params);
  // SQLite and PostgreSQL both use backslash LIKE escapes, but PostgreSQL
  // requires an explicit escape string literal to keep it a single character.
  sql = sql.replace(/ESCAPE '\\\\'/gi, "ESCAPE E'\\\\\\\\'");
  let index = 0;
  sql = sql.replace(/\?/g, () => "$" + (++index));
  for (const column of BOOLEAN_COLUMNS) {
    const pattern = new RegExp("\\b" + column + "\\s*=\\s*([01])\\b", "gi");
    sql = sql.replace(pattern, (_m, bit) => column + " = " + (bit === "1" ? "TRUE" : "FALSE"));
  }
  if (ignoredInsert && !/\bON\s+CONFLICT\b/i.test(sql)) sql += " ON CONFLICT DO NOTHING";
  return { sql, params };
}

class PostgresPreparedStatement {
  private values: unknown[] = [];
  private readonly client: PgClientLike;
  private readonly sql: string;
  constructor(client: PgClientLike, sql: string) {
    this.client = client;
    this.sql = sql;
  }

  bind(...values: unknown[]) {
    this.values = values;
    return this;
  }

  async all<T = Record<string, unknown>>() {
    const query = translateD1Sql(this.sql, this.values);
    const result = await this.client.query(query.sql, query.params);
    return { results: result.rows as T[], success: true, meta: { changes: result.rowCount ?? 0 } };
  }

  async first<T = Record<string, unknown>>(columnName?: string): Promise<T | null> {
    const { results } = await this.all<T>();
    const row = results[0] ?? null;
    if (row && columnName) return (row as Record<string, unknown>)[columnName] as T;
    return row;
  }

  async run() {
    const query = translateD1Sql(this.sql, this.values);
    const result = await this.client.query(query.sql, query.params);
    return { success: true, meta: { changes: result.rowCount ?? 0 } };
  }

  toQuery() {
    return translateD1Sql(this.sql, this.values);
  }
}

export class PostgresD1Database {
  private readonly client: Client;
  constructor(client: Client) {
    this.client = client;
  }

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
