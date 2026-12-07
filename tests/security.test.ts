import test from "node:test";
import assert from "node:assert/strict";
import { rateLimit, sameOrigin, hasValidCronAuth } from "../src/lib/server/security";

test("same-origin guard rejects missing and foreign origins", () => {
  assert.equal(sameOrigin(new Request("https://app.example/api/x")), false);
  assert.equal(sameOrigin(new Request("https://app.example/api/x", { headers: { origin: "https://evil.example" } })), false);
  assert.equal(sameOrigin(new Request("https://app.example/api/x", { headers: { origin: "https://app.example" } })), true);
});

test("rate limiter blocks requests above configured limit", () => {
  const req = () => new Request("https://app.example/api/x", { headers: { "x-forwarded-for": "192.0.2.10" } });
  assert.equal(rateLimit(req(), "unit-test", 2, 60_000), null);
  assert.equal(rateLimit(req(), "unit-test", 2, 60_000), null);
  assert.equal(rateLimit(req(), "unit-test", 2, 60_000)?.status, 429);
});

test("cron authorization requires matching bearer secret", () => {
  process.env.CRON_SECRET = "unit-test-secret";
  assert.equal(hasValidCronAuth(new Request("https://app.example/api/cron", { headers: { authorization: "Bearer unit-test-secret" } })), true);
  assert.equal(hasValidCronAuth(new Request("https://app.example/api/cron", { headers: { authorization: "Bearer wrong" } })), false);
  delete process.env.CRON_SECRET;
});
