import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createFakeJev } from "../scripts/fake-jev.ts";
import { askJev, parseConfig, redact } from "../src/jev.ts";
import type { QuestionSet } from "../src/types.ts";

const questions: QuestionSet = {
  route: {
    type: "choice",
    instructions: "Pick a model profile.",
    criteria: { cheap: "Simple task.", standard: "Normal task.", strong: "Hard task." },
  },
};

function configFor(port: number, env: Record<string, string> = {}) {
  return parseConfig({
    JEV_PROVIDER: "opencode",
    JEV_BASE_URL: `http://127.0.0.1:${port}`,
    JEV_MODEL: "fake-jev",
    OPENCODE_API_KEY: "fake-key",
    ...env,
  });
}

test("success returns typed answers and latency", async () => {
  const fake = await createFakeJev();
  try {
    const result = await askJev(configFor(fake.port), "ROUTE:cheap", questions);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.model, "fake-jev");
    assert.equal(result.answers.route?.type, "choice");
    assert.equal(result.answers.route?.type === "choice" ? result.answers.route.choice : undefined, "cheap");
    assert.ok(result.latencyMs >= 0);
  } finally {
    await fake.close();
  }
});

test("choice, score, and noul answers are all supported", async () => {
  const fake = await createFakeJev();
  try {
    const result = await askJev(configFor(fake.port), "DESTRUCTIVE", {
      route: {
        type: "choice",
        instructions: "Pick a model profile.",
        criteria: { cheap: "Simple task.", standard: "Normal task.", strong: "Hard task." },
      },
      quality: { type: "score", instructions: "Score it.", legend: ["low", "high"] },
      destructive: { type: "noul", instructions: "Is it destructive?" },
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.answers.quality?.type, "score");
    assert.equal(result.answers.destructive?.type, "noul");
    assert.equal(result.answers.destructive?.type === "noul" ? result.answers.destructive.noul : 0, 0.97);
  } finally {
    await fake.close();
  }
});

test("missing key fails open without a request", async () => {
  const fake = await createFakeJev();
  try {
    const result = await askJev(
      parseConfig({ JEV_BASE_URL: `http://127.0.0.1:${fake.port}`, OPENCODE_AUTH_FILE: "/nonexistent/auth.json" }),
      "state",
      questions,
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "missing_key");
    assert.equal(fake.lastRequest(), undefined);
  } finally {
    await fake.close();
  }
});

test("401 fails open with an HTTP status", async () => {
  const fake = await createFakeJev();
  try {
    const result = await askJev(configFor(fake.port), "HTTP_401", questions);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "http_error");
    assert.equal(result.status, 401);
  } finally {
    await fake.close();
  }
});

test("timeout fails open instead of hanging", async () => {
  const fake = await createFakeJev();
  try {
    const started = performance.now();
    const result = await askJev(configFor(fake.port, { JEV_TIMEOUT_MS: "100" }), "TIMEOUT", questions);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "timeout");
    assert.ok(performance.now() - started < 1500);
  } finally {
    await fake.close();
  }
});

test("malformed JSON and malformed answers fail open", async () => {
  const fake = await createFakeJev();
  try {
    const brokenJson = await askJev(configFor(fake.port), "MALFORMED", questions);
    const brokenAnswer = await askJev(configFor(fake.port), "MALFORMED_ANSWER", questions);
    assert.equal(brokenJson.ok, false);
    assert.equal(brokenAnswer.ok, false);
    if (brokenJson.ok || brokenAnswer.ok) return;
    assert.equal(brokenJson.reason, "malformed_response");
    assert.equal(brokenAnswer.reason, "malformed_response");
  } finally {
    await fake.close();
  }
});

test("oversized state fails open", async () => {
  const fake = await createFakeJev();
  try {
    const result = await askJev(configFor(fake.port, { JEV_MAX_STATE_CHARS: "10" }), "a state that is too long", questions);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.reason, "state_too_large");
  } finally {
    await fake.close();
  }
});

test("unknown choice is preserved for policy fallback", async () => {
  const fake = await createFakeJev();
  try {
    const result = await askJev(configFor(fake.port), "UNKNOWN_OPTION", questions);
    assert.equal(result.ok, true);
    if (!result.ok || result.answers.route?.type !== "choice") return;
    assert.equal(result.answers.route.choice, "maybe");
  } finally {
    await fake.close();
  }
});

test("credential-shaped strings never leave the process", async () => {
  const fake = await createFakeJev();
  try {
    const secret = "sk-abcdefghijklmnopqrstuvwxyz";
    const result = await askJev(configFor(fake.port), `key=${secret} password=hunter2hunter2`, questions);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const sent = fake.lastRequest()?.state ?? "";
    assert.ok(!sent.includes(secret));
    assert.ok(!sent.includes("hunter2hunter2"));
    assert.ok(sent.includes("[REDACTED:"));
    assert.ok(result.redactions >= 2);
  } finally {
    await fake.close();
  }
});

test("credential-shaped strings in question instructions never leave the process", async () => {
  const fake = await createFakeJev();
  try {
    const secret = "sk-abcdefghijklmnopqrstuvwxyz";
    const result = await askJev(configFor(fake.port), "safe state", {
      check: { type: "noul", instructions: `The action includes ${secret}.` },
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const sent = JSON.stringify(fake.lastRequest());
    assert.ok(!sent.includes(secret));
    assert.ok(sent.includes("[REDACTED:"));
  } finally {
    await fake.close();
  }
});

test("redact covers bearer, JWT, and private keys", () => {
  const input = [
    "Authorization: Bearer abcdefghijklmnop",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.signature123",
    "-----BEGIN RSA PRIVATE KEY-----",
    "MIIEow",
    "-----END RSA PRIVATE KEY-----",
  ].join("\n");
  const result = redact(input);
  assert.ok(!result.text.includes("abcdefghijklmnop"));
  assert.ok(!result.text.includes("eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(!result.text.includes("MIIEow"));
  assert.ok(result.count >= 3);
});

test("config supports provider, model, base URL, timeout, and keys", () => {
  const zen = parseConfig({ OPENCODE_API_KEY: "zen-key" });
  assert.equal(zen.provider, "opencode");
  assert.equal(zen.model, "jev-1.13");
  assert.equal(zen.baseUrl, "https://opencode.ai/inference/systemone/v1/systemone");
  assert.equal(zen.timeoutMs, 2000);

  const direct = parseConfig({
    JEV_PROVIDER: "typesafe",
    JEV_MODEL: "jev-latest",
    JEV_BASE_URL: "http://example.test/systemone/",
    JEV_TIMEOUT_MS: "750",
    TYPESAFE_API_KEY: "ts-key",
  });
  assert.equal(direct.provider, "typesafe");
  assert.equal(direct.model, "jev-latest");
  assert.equal(direct.baseUrl, "http://example.test/systemone");
  assert.equal(direct.timeoutMs, 750);
  assert.equal(direct.apiKey, "ts-key");
});

test("safety gate defaults off and only accepts explicit deny or ask modes", () => {
  assert.equal(parseConfig({}).safetyGate, "off");
  assert.equal(parseConfig({ JEV_SAFETY_GATE: "off" }).safetyGate, "off");
  assert.equal(parseConfig({ JEV_SAFETY_GATE: "deny" }).safetyGate, "deny");
  assert.equal(parseConfig({ JEV_SAFETY_GATE: "ask" }).safetyGate, "ask");
  assert.equal(parseConfig({ JEV_SAFETY_GATE: "enforce" }).safetyGate, "ask");
  assert.equal(parseConfig({ JEV_SAFETY_GATE: "nonsense" }).safetyGate, "off");
});

test("OpenCode auth store supplies the Zen key when the environment has none", () => {
  const directory = mkdtempSync(join(tmpdir(), "jev-auth-"));
  const file = join(directory, "auth.json");
  try {
    writeFileSync(file, JSON.stringify({ "opencode-go": { type: "api", key: "stored-key" } }));
    assert.equal(parseConfig({ OPENCODE_AUTH_FILE: file }).apiKey, "stored-key");
    assert.equal(parseConfig({ OPENCODE_AUTH_FILE: file, OPENCODE_API_KEY: "env-key" }).apiKey, "env-key");
    assert.equal(parseConfig({ JEV_PROVIDER: "typesafe", OPENCODE_AUTH_FILE: file }).apiKey, undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("missing or malformed OpenCode auth stores fail open", () => {
  const directory = mkdtempSync(join(tmpdir(), "jev-auth-"));
  const malformed = join(directory, "malformed.json");
  try {
    writeFileSync(malformed, "{ not json");
    assert.equal(parseConfig({ OPENCODE_AUTH_FILE: join(directory, "missing.json") }).apiKey, undefined);
    assert.equal(parseConfig({ OPENCODE_AUTH_FILE: malformed }).apiKey, undefined);
    assert.equal(parseConfig({ OPENCODE_AUTH_FILE: directory }).apiKey, undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
