import assert from "node:assert/strict";
import test from "node:test";
import { decideInputSchema } from "../src/tool-schema.ts";

const choice = {
  kind: "choice",
  id: "next",
  instructions: "Pick the next step.",
  criteria: { a: "Option A.", b: "Option B." },
  fallback: "a",
};

const noul = {
  kind: "noul",
  id: "safe",
  instructions: "The action is safe.",
  fallback: false,
};

function parseGeneric(decisions: unknown[]) {
  return decideInputSchema.safeParse({
    state: "known inputs",
    policy: "generic",
    facts: { decisions },
  });
}

test("generic input accepts choice and noul decisions", () => {
  assert.equal(parseGeneric([choice, noul]).success, true);
});

test("generic input rejects a fallback outside the criteria", () => {
  assert.equal(parseGeneric([{ ...choice, fallback: "c" }]).success, false);
});

test("generic input rejects an out of range threshold", () => {
  assert.equal(parseGeneric([{ ...choice, apply: 1.5 }]).success, false);
});

test("generic input rejects duplicate ids and an empty decision list", () => {
  assert.equal(parseGeneric([choice, { ...noul, id: "next" }]).success, false);
  assert.equal(parseGeneric([]).success, false);
});

test("generic noul rejects an inverted threshold", () => {
  assert.equal(parseGeneric([{ ...noul, yes: 0.2, no: 0.8 }]).success, false);
});
