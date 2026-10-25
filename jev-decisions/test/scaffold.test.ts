import assert from "node:assert/strict";
import test from "node:test";
import { createFakeJev } from "../scripts/fake-jev.ts";

test("fake Jev answers typed questions deterministically", async () => {
  const fake = await createFakeJev();
  try {
    const body = {
      model: "fake-jev",
      state: "scaffold",
      questions: {
        route: {
          type: "choice",
          instructions: "Pick a profile.",
          criteria: { cheap: "Easy.", standard: "Normal.", strong: "Hard." },
        },
      },
    };
    const first = await fetch(`http://127.0.0.1:${fake.port}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const second = await fetch(`http://127.0.0.1:${fake.port}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    assert.deepEqual(await first.json(), await second.json());
    assert.equal(fake.lastRequest()?.state, "scaffold");
  } finally {
    await fake.close();
  }
});

test("fake Jev reports failure modes through state markers", async () => {
  const fake = await createFakeJev();
  try {
    const post = (state: string) =>
      fetch(`http://127.0.0.1:${fake.port}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "fake-jev", state, questions: {} }),
      });

    assert.equal((await post("HTTP_401")).status, 401);
    const malformed = await post("MALFORMED");
    assert.ok(!(await malformed.text()).includes("answers"));
  } finally {
    await fake.close();
  }
});
