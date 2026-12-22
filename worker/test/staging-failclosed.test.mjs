import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("staging Worker fails closed without Hyperdrive and never falls back to D1", async () => {
  const request = new Request("https://staging-api.example.test/api/v1/stations");
  const response = await worker.fetch(request, {
    APP_ENV: "staging",
    FIREBASE_PROJECT_ID: "chargewise-7e46f",
  }, {
    waitUntil() {},
  });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.match(body.detail, /shared database is temporarily unavailable/i);
});
