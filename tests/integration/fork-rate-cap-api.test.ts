/**
 * Fork hardening: the hard rate cap as HTTP clients see it.
 * Runs against the mock Proton API; under vitest the cap never sleeps and
 * never touches the data dir, but it does count.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { createTestServer, type TestServer } from "../helpers/test-server.js";
import { resetRateCap } from "../../src/lumo-client/rate-cap.js";

const cap = vi.hoisted(() => ({
  enabled: true,
  minGapMs: 0,
  perMinute: 1000,
  perHour: 1000,
  perDay: 1000,
  imagesPerDay: 1000,
  maxImagesPerRequest: 4,
  maxQueued: 10,
}));
const DEFAULTS = { ...cap };

vi.mock("../../src/app/config.js", async (orig) => ({
  ...(await orig<typeof import("../../src/app/config.js")>()),
  getRateCapConfig: () => cap,
  getEnableImageTools: () => true,
}));

const post = (ts: TestServer, path: string, body: unknown) =>
  fetch(`${ts.baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const chat = (stream = false) => ({
  model: "lumo",
  stream,
  messages: [{ role: "user", content: "hello" }],
});

async function expectCapError(res: Response) {
  expect(res.status).toBe(429);
  const retryAfter = Number(res.headers.get("retry-after"));
  expect(retryAfter).toBeGreaterThan(0);
  const body = await res.json();
  expect(body.error.type).toBe("rate_limit_error");
  expect(body.error.code).toBe("rate_cap");
  expect(body.error.message).toMatch(/rate cap/i);
  return body;
}

describe("fork: rate cap over HTTP", () => {
  let ts: TestServer;
  let imgTs: TestServer;

  beforeAll(async () => {
    ts = await createTestServer("success");
    imgTs = await createTestServer("imageGeneration");
  });
  afterAll(async () => {
    await ts.close();
    await imgTs.close();
  });
  beforeEach(() => {
    resetRateCap();
    Object.assign(cap, DEFAULTS);
  });

  it("chat completions: 429 with Retry-After once the hourly cap is used", async () => {
    cap.perHour = 1;
    expect((await post(ts, "/v1/chat/completions", chat())).status).toBe(200);
    const body = await expectCapError(
      await post(ts, "/v1/chat/completions", chat()),
    );
    expect(body.error.message).toContain("rateCap.perHour");
  });

  it("chat completions (streaming): a true 429 before any bytes are sent", async () => {
    cap.perDay = 1;
    expect((await post(ts, "/v1/chat/completions", chat())).status).toBe(200);
    await expectCapError(await post(ts, "/v1/chat/completions", chat(true)));
  });

  it("responses: 429 once the cap is used", async () => {
    cap.perHour = 1;
    expect((await post(ts, "/v1/chat/completions", chat())).status).toBe(200);
    const res = await post(ts, "/v1/responses", {
      model: "lumo",
      input: "hello",
    });
    await expectCapError(res);
  });

  it("images: 429 once the daily image cap is used", async () => {
    cap.imagesPerDay = 1;
    const ok = await post(imgTs, "/v1/images/generations", { prompt: "a cat" });
    expect(ok.status).toBe(200);
    const body = await expectCapError(
      await post(imgTs, "/v1/images/generations", { prompt: "a dog" }),
    );
    expect(body.error.message).toContain("rateCap.imagesPerDay");
  });

  it("images: plain chat still works when only the image cap is used up", async () => {
    cap.imagesPerDay = 1;
    await post(imgTs, "/v1/images/generations", { prompt: "a cat" });
    expect((await post(ts, "/v1/chat/completions", chat())).status).toBe(200);
  });

  it("images: n above maxImagesPerRequest is a 400 that names the setting", async () => {
    const res = await post(imgTs, "/v1/images/generations", {
      prompt: "x",
      n: 5,
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.param).toBe("n");
    expect(body.error.message).toContain("maxImagesPerRequest");
  });

  it("images: n > 1 stops at the cap and returns what was made", async () => {
    cap.imagesPerDay = 2;
    const res = await post(imgTs, "/v1/images/generations", {
      prompt: "x",
      n: 4,
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toHaveLength(2);
  });

  it("queue: refuses at once when too many requests are waiting", async () => {
    cap.maxQueued = 0;
    await expectCapError(await post(ts, "/v1/chat/completions", chat()));
  });

  it("disabled cap lets calls through", async () => {
    cap.enabled = false;
    cap.perHour = 1;
    for (let i = 0; i < 3; i++) {
      expect((await post(ts, "/v1/chat/completions", chat())).status).toBe(200);
    }
  });
});
