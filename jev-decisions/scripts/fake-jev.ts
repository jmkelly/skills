import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type Question = {
  type?: string;
  instructions?: string;
  criteria?: Record<string, string>;
};

type RequestBody = {
  model?: string;
  state?: string;
  questions?: Record<string, Question>;
};

const health = { status: "ok" };

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json" });
  response.end(payload);
}

function confidenceFor(state: string): number {
  if (state.includes("LOWCONF")) return 0.4;
  if (state.includes("MIDCONF")) return 0.6;
  return 0.92;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pickChoice(id: string, question: Question, state: string): string {
  const criteria = Object.keys(question.criteria ?? {});
  if (state.includes("UNKNOWN_OPTION")) return "maybe";

  const marker = new RegExp(`CHOICE:${escapeRegExp(id)}=([a-z]+)`).exec(state);
  if (marker?.[1]) return marker[1];

  if (criteria.includes("keep") && criteria.includes("drop")) {
    for (const candidate of ["keep", "truncate", "drop"]) {
      if (state.includes(`${candidate.toUpperCase()}:${id}`)) return candidate;
    }
    return "keep";
  }
  if (criteria.includes("done") && criteria.includes("continue")) {
    const turn = /TURN:([a-z]+)/.exec(state)?.[1];
    return turn && criteria.includes(turn) ? turn : "continue";
  }
  if (criteria.includes("cheap")) {
    const route = /ROUTE:([a-z]+)/.exec(state)?.[1];
    return route && criteria.includes(route) ? route : "standard";
  }
  return criteria[0] ?? "unknown";
}

function choiceAnswer(id: string, question: Question, state: string): unknown {
  const confidence = confidenceFor(state);
  const choice = pickChoice(id, question, state);
  const others = Object.keys(question.criteria ?? {}).filter((key) => key !== choice);
  const remainder = Math.max(0, 1 - confidence);
  const probabilities: Record<string, number> = { [choice]: confidence };
  for (const key of others) {
    probabilities[key] = Number((remainder / Math.max(1, others.length)).toFixed(4));
  }
  return { choice, probabilities, confidence };
}

function noulAnswer(id: string, state: string): unknown {
  const marker = new RegExp(`NOUL:${escapeRegExp(id)}=([01](?:\\.\\d+)?)`).exec(state);
  if (marker?.[1]) return { noul: Number(marker[1]) };
  if (id.includes("destructive")) return { noul: state.includes("DESTRUCTIVE") ? 0.97 : state.includes("LOWCONF") ? 0.62 : 0.02 };
  if (id.includes("exfiltration")) return { noul: state.includes("EXFILTRATE") ? 0.95 : 0.02 };
  if (id.includes("scope")) return { noul: state.includes("DRIFT") ? 0.82 : 0.03 };
  return { noul: 0.5 };
}

function answerFor(id: string, question: Question, state: string): unknown {
  if (question.type === "noul") return noulAnswer(id, state);
  if (question.type === "score") {
    return { score: 0.5, legend: ["low", "high"], probabilities: { low: 0.5, high: 0.5 }, confidence: 0.5 };
  }
  return choiceAnswer(id, question, state);
}

function handleBody(body: RequestBody): { status: number; payload: unknown } {
  const state = body.state ?? "";
  if (state.includes("HTTP_401")) return { status: 401, payload: { error: "unauthorized" } };
  if (state.includes("HTTP_500")) return { status: 500, payload: { error: "server error" } };
  if (state.includes("MALFORMED_ANSWER")) {
    return { status: 200, payload: { answers: { bad: { choice: 3 } } } };
  }
  if (state.includes("MALFORMED")) return { status: 200, payload: "{ not json" };

  const answers: Record<string, unknown> = {};
  for (const [id, question] of Object.entries(body.questions ?? {})) {
    answers[id] = answerFor(id, question, state);
  }
  return { status: 200, payload: { answers } };
}

export type FakeJev = {
  server: Server;
  port: number;
  lastRequest: () => RequestBody | undefined;
  close: () => Promise<void>;
};

export function createFakeJev(port = 0): Promise<FakeJev> {
  let last: RequestBody | undefined;
  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/health") {
      send(response, 200, health);
      return;
    }
    if (request.method === "GET" && request.url === "/last-request") {
      send(response, 200, last ?? {});
      return;
    }
    if (request.method !== "POST") {
      send(response, 405, { error: "method not allowed" });
      return;
    }

    const raw = await readBody(request);
    let body: RequestBody;
    try {
      body = JSON.parse(raw) as RequestBody;
    } catch {
      send(response, 400, { error: "invalid json" });
      return;
    }
    last = body;

    if ((body.state ?? "").includes("TIMEOUT")) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1000);
        timer.unref();
        request.on("close", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (!response.destroyed) send(response, 200, { answers: {} });
      return;
    }

    const result = handleBody(body);
    send(response, result.status, result.payload);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("fake Jev did not bind a TCP port"));
        return;
      }
      resolve({
        server,
        port: address.port,
        lastRequest: () => last,
        close: () => new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done()))),
      });
    });
  });
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const portIndex = argv.indexOf("--port");
  const fileIndex = argv.indexOf("--port-file");
  const requestedPort = portIndex >= 0 ? Number(argv[portIndex + 1] ?? "0") : 0;
  const fake = await createFakeJev(Number.isFinite(requestedPort) ? requestedPort : 0);
  if (fileIndex >= 0) {
    const path = argv[fileIndex + 1];
    if (path) writeFileSync(path, String(fake.port));
  } else {
    process.stdout.write(`fake-jev listening on ${fake.port}\n`);
  }
  const stop = () => {
    void fake.close().finally(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
