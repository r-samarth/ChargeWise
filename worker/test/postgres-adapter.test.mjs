import { test } from "node:test";
import assert from "node:assert/strict";
import { PostgresD1Database, translateD1Sql } from "../src/postgres-adapter.ts";

test("translates D1 positional parameters to PostgreSQL placeholders", () => {
  const result = translateD1Sql("SELECT * FROM users WHERE id = ? AND email = ?", ["u1", "a@b.test"]);
  assert.equal(result.sql, "SELECT * FROM users WHERE id = $1 AND email = $2");
  assert.deepEqual(result.params, ["u1", "a@b.test"]);
});

test("translates INSERT OR IGNORE to PostgreSQL ON CONFLICT DO NOTHING", () => {
  const result = translateD1Sql(
    "INSERT OR IGNORE INTO user_preferences (user_id, preferences_json, updated_at) VALUES (?, ?, ?)",
    ["u1", "{}", "2026-12-22T00:00:00Z"],
  );
  assert.match(result.sql, /^INSERT INTO user_preferences/);
  assert.match(result.sql, /ON CONFLICT DO NOTHING$/);
  assert.deepEqual(result.params, ["u1", "{}", "2026-12-22T00:00:00Z"]);
});

test("converts D1 integer boolean comparisons and bindings", () => {
  const select = translateD1Sql("SELECT * FROM charging_stations WHERE is_active = 1 AND pricing_verified = 0");
  assert.match(select.sql, /is_active = TRUE/);
  assert.match(select.sql, /pricing_verified = FALSE/);

  const update = translateD1Sql("UPDATE notifications SET read = ? WHERE id = ?", [1, "n1"]);
  assert.deepEqual(update.params, [true, "n1"]);
});

test("converts boolean values in INSERT statements", () => {
  const literal = translateD1Sql(
    "INSERT INTO charging_stations (id, pricing_verified, is_active) VALUES (?, 0, 1)",
    ["s1"],
  );
  assert.match(literal.sql, /VALUES \(\$1, FALSE, TRUE\)/);

  const bound = translateD1Sql(
    "INSERT INTO vehicles (id, is_default, nickname) VALUES (?, ?, ?)",
    ["v1", 0, "Daily"],
  );
  assert.deepEqual(bound.params, ["v1", false, "Daily"]);
});

test("PostgreSQL batch preserves D1 atomic batch semantics", async () => {
  const calls = [];
  const fakeClient = { query: async (sql, params = []) => {
    calls.push({ sql, params });
    return { rows: [], rowCount: 1 };
  }};
  const db = new PostgresD1Database(fakeClient);
  await db.batch([
    db.prepare("UPDATE vehicles SET is_default = ? WHERE id = ?").bind(0, "v1"),
    db.prepare("UPDATE vehicles SET is_default = ? WHERE id = ?").bind(1, "v2"),
  ]);
  assert.deepEqual(calls.map((c) => c.sql), [
    "BEGIN",
    "UPDATE vehicles SET is_default = $1 WHERE id = $2",
    "UPDATE vehicles SET is_default = $1 WHERE id = $2",
    "COMMIT",
  ]);
  assert.deepEqual(calls[1].params, [false, "v1"]);
  assert.deepEqual(calls[2].params, [true, "v2"]);
});

test("PostgreSQL batch rolls back on the first failed statement", async () => {
  const calls = [];
  const fakeClient = { query: async (sql) => {
    calls.push(sql);
    if (sql.includes("broken_table")) throw new Error("relation does not exist");
    return { rows: [], rowCount: 1 };
  }};
  const db = new PostgresD1Database(fakeClient);
  await assert.rejects(() => db.batch([
    db.prepare("UPDATE vehicles SET is_default = 1 WHERE id = ?").bind("v1"),
    db.prepare("UPDATE broken_table SET value = 1"),
  ]), /relation does not exist/);
  assert.deepEqual(calls, [
    "BEGIN",
    "UPDATE vehicles SET is_default = TRUE WHERE id = $1",
    "UPDATE broken_table SET value = 1",
    "ROLLBACK",
  ]);
});

test("converts SQLite LIKE escape syntax to PostgreSQL E-string", () => {
  const result = translateD1Sql("SELECT * FROM charging_stations WHERE LOWER(name) LIKE LOWER(?) ESCAPE '\\\\'");
  assert.match(result.sql, /ESCAPE E'\\\\'/);
});
