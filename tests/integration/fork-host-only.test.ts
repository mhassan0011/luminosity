/**
 * Fork hardening: the rate cap (and other host-only keys) cannot be changed
 * through the HTTP API: not by a change, not by a reset, not by "reset all",
 * not by importing a snapshot.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { createConfigRouter } from "../../src/api/routes/config.js";
import {
  setupAuthMiddleware,
  setupReadyMiddleware,
} from "../../src/api/middleware.js";
import { setDataDir } from "../../src/app/paths.js";
import { listen, closeServer } from "../helpers/listen.js";
import type { Application } from "../../src/app/index.js";

const KEY = "fork-test-key-not-secret-0123456789";
const OWNER_YAML = [
  "server:",
  '  apiKey: "owner-key-not-secret-0123456789"',
  '  host: "127.0.0.1"',
  "  rateCap:",
  "    perDay: 100",
  "    perHour: 20",
  "",
].join("\n");

const put = (baseUrl: string, body: unknown) =>
  fetch(`${baseUrl}/v1/config`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

describe("fork: host-only config cannot be changed over HTTP", () => {
  let server: Server;
  let baseUrl: string;
  let tmpDir: string;
  const yaml = () => readFileSync(join(tmpDir, "config.yaml"), "utf8");

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fork-host-only-"));
    setDataDir(tmpDir);
    const app = express();
    app.use(express.json());
    app.use(setupAuthMiddleware(KEY));
    app.use(setupReadyMiddleware(() => false));
    app.use(
      createConfigRouter(
        { isAuthenticated: () => false } as unknown as Application,
        { onSaved: () => {} },
      ),
    );
    ({ server, baseUrl } = await listen(app));
  });

  afterAll(async () => {
    await closeServer(server);
    setDataDir(undefined);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    writeFileSync(join(tmpDir, "config.yaml"), OWNER_YAML);
  });

  it.each([
    ["server.rateCap.enabled", false],
    ["server.rateCap.perDay", 100000],
    ["server.rateCap.perHour", 100000],
    ["server.rateCap.perMinute", 1000],
    ["server.rateCap.minGapMs", 0],
    ["server.rateCap.imagesPerDay", 1000],
    ["server.rateCap.maxImagesPerRequest", 10],
    ["server.rateCap.maxQueued", 1000],
  ])("refuses a change of %s", async (path, value) => {
    const res = await put(baseUrl, { changes: { [path]: value } });
    expect(res.status).toBe(403);
    expect(yaml()).toBe(OWNER_YAML);
  });

  it("refuses the whole rateCap section as one path", async () => {
    const res = await put(baseUrl, {
      changes: { "server.rateCap": { enabled: false } },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(yaml()).toBe(OWNER_YAML);
  });

  it("refuses resetting a lowered cap back to the (higher) default", async () => {
    const res = await put(baseUrl, {
      resets: ["server.rateCap.perDay"],
    });
    expect(res.status).toBe(403);
    expect(yaml()).toContain("perDay: 100");
  });

  it("'reset all' leaves host-only settings alone", async () => {
    const res = await put(baseUrl, { resetAll: true });
    expect(res.status).toBe(200);
    expect(yaml()).toContain("perDay: 100");
    expect(yaml()).toContain("perHour: 20");
    expect(yaml()).toContain("host:");
  });

  it("an imported snapshot cannot change or reset the cap", async () => {
    const snapshot = {
      $format: "lumo-box-config",
      version: "1.0.0",
      exportedAt: new Date().toISOString(),
      changes: {
        "server.rateCap.enabled": false,
        "server.enableWebSearch": true,
      },
    };
    const res = await fetch(`${baseUrl}/v1/config/import`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ snapshot }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.report.hostOnlySkipped).toContain("server.rateCap.enabled");
    const after = yaml();
    expect(after).toContain("enableWebSearch: true");
    expect(after).toContain("perDay: 100");
    expect(after).toContain("perHour: 20");
    expect(after).not.toMatch(/enabled:\s*false/);
  });
});
