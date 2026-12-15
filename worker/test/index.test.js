import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker from "../src/index.js";

const originalFetch = globalThis.fetch;
const origin = "https://school.example";
const env = {
  ALLOWED_ORIGIN: origin,
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/test/exec",
  API_SHARED_SECRET: "test-secret"
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("answers browser preflight requests for the configured origin", async () => {
  const result = await worker.fetch(new Request("https://api.example/api", {
    method: "OPTIONS",
    headers: { Origin: origin }
  }), env);

  assert.equal(result.status, 204);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), origin);
});

test("rejects requests from a different origin", async () => {
  const result = await worker.fetch(new Request("https://api.example/api", {
    method: "POST",
    headers: { Origin: "https://other.example" }
  }), env);

  assert.equal(result.status, 403);
  assert.equal((await result.json()).ok, false);
});

test("forwards the sign-in token and action to Apps Script", async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, env.APPS_SCRIPT_URL);
    const body = JSON.parse(options.body);
    assert.equal(body.secret, env.API_SHARED_SECRET);
    assert.equal(body.idToken, "google-id-token");
    assert.equal(body.action, "listStudents");
    assert.deepEqual(body.payload, {});
    return new Response(JSON.stringify({ ok: true, students: [] }), {
      headers: { "Content-Type": "application/json" }
    });
  };

  const result = await worker.fetch(new Request("https://api.example/api", {
    method: "POST",
    headers: {
      Origin: origin,
      Authorization: "Bearer google-id-token",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ action: "listStudents" })
  }), env);

  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), origin);
  assert.deepEqual(await result.json(), { ok: true, students: [] });
});
