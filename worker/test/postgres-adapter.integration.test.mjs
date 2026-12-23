import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { PostgresD1Database } from "../src/postgres-adapter.ts";

test("PostgreSQL integration: D1-compatible reads, booleans, ignore inserts and atomic batches", {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const db = new PostgresD1Database(client);
    await client.query(`
      CREATE TEMP TABLE chargewise_adapter_test (
        id text PRIMARY KEY,
        is_active boolean NOT NULL,
        label text NOT NULL
      )
    `);

    await db.prepare(
      "INSERT INTO chargewise_adapter_test (id, is_active, label) VALUES (?, ?, ?)",
    ).bind("station-1", 1, "Mysuru").run();

    await db.prepare(
      "INSERT OR IGNORE INTO chargewise_adapter_test (id, is_active, label) VALUES (?, ?, ?)",
    ).bind("station-1", 0, "duplicate").run();

    const first = await db.prepare(
      "SELECT * FROM chargewise_adapter_test WHERE is_active = 1",
    ).first();
    assert.equal(first.id, "station-1");
    assert.equal(first.is_active, true);
    assert.equal(first.label, "Mysuru");

    await db.batch([
      db.prepare("UPDATE chargewise_adapter_test SET is_active = ? WHERE id = ?").bind(0, "station-1"),
      db.prepare("UPDATE chargewise_adapter_test SET label = ? WHERE id = ?").bind("Updated", "station-1"),
    ]);

    const rows = await db.prepare("SELECT * FROM chargewise_adapter_test").all();
    assert.equal(rows.results.length, 1);
    assert.equal(rows.results[0].is_active, false);
    assert.equal(rows.results[0].label, "Updated");

    await assert.rejects(() => db.batch([
      db.prepare("UPDATE chargewise_adapter_test SET label = ? WHERE id = ?").bind("Rollback", "station-1"),
      db.prepare("UPDATE chargewise_missing_table SET label = ?").bind("fail"),
    ]));

    const afterRollback = await db.prepare(
      "SELECT label FROM chargewise_adapter_test WHERE id = ?",
    ).bind("station-1").first();
    assert.equal(afterRollback.label, "Updated");
  } finally {
    await client.end();
  }
});
