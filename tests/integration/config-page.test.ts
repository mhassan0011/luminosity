import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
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

const KEY = "test-key";
const authFetch = (url: string, init: RequestInit = {}) =>
  fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, ...init.headers },
  });

describe("config page", () => {
  let server: Server;
  let baseUrl: string;
  let tmpDir: string;
  let saved = false;
  let mockApp: Application;

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "lumo-config-ui-"));
    setDataDir(tmpDir);
    mockApp = {
      isAuthenticated: () => false,
    } as unknown as Application;
    const app = express();
    app.use(express.json());
    app.use(setupAuthMiddleware(KEY));
    app.use(setupReadyMiddleware(() => false));
    app.use(
      createConfigRouter(mockApp, {
        onSaved: () => {
          saved = true;
        },
      }),
    );
    ({ server, baseUrl } = await listen(app));
  });

  afterAll(async () => {
    await closeServer(server);
    setDataDir(undefined);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    saved = false;
    writeFileSync(
      join(tmpDir, "config.yaml"),
      [
        "server:",
        '  apiKey: "super-secret-key"',
        "  enableWebSearch: false",
        "",
      ].join("\n"),
    );
  });

  afterEach(() => {
    saved = false;
  });

  it("serves the form with the API key", async () => {
    const res = await authFetch(`${baseUrl}/config`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/html/);
    const html = await res.text();
    expect(html).toContain("leave blank to keep");
    expect(html).toContain("Prompts");
    expect(html).toContain("data-help");
    expect(html).toContain("extraBlock");
    expect(html).toContain("field.examples");
    expect(html).toContain("data-copy");
    expect(html).toContain("waitUntilUp");
    expect(html).toContain("location.reload()");
    expect(html).toContain("lumo-box-theme");
    expect(html).toContain("btn-default");
    expect(html).toContain("data-undo");
    expect(html).toContain("field.kind !== 'secret'");
    expect(html).toContain("data-cat");
    expect(html).toContain('href="/auth"');
    expect(html).toContain("lumo-box-config-saved");
    expect(html).toContain(
      "Reset all visible fields to defaults? This does not save",
    );
    expect(html).not.toContain("super-secret-key");
  });

  it("never returns the API key", async () => {
    const res = await authFetch(`${baseUrl}/v1/config`);
    expect(res.status).toBe(200);
    const body = await res.json();
    const dumped = JSON.stringify(body);
    expect(dumped).not.toContain("super-secret-key");
    const key = body.fields.find(
      (f: { path: string }) => f.path === "server.apiKey",
    );
    expect(key.kind).toBe("secret");
    expect(key.value).toBeNull();
    expect(body.current.server.apiKey).toBeNull();
  });

  it("export never includes the API key, even when ?secrets=true is sent", async () => {
    const res = await authFetch(`${baseUrl}/v1/config/export?secrets=true`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain("super-secret-key");
  });

  it("refuses web edits of host-only settings (executables, paths)", async () => {
    for (const changes of [
      { "auth.vault.path": "/tmp/attacker-vault" },
      { "auth.login.binaryPath": "/bin/sh" },
      { "log.filePath": "/etc/cron.d/x" },
      { "log.messageContent": true },
      { "server.host": "0.0.0.0" },
    ]) {
      const res = await authFetch(`${baseUrl}/v1/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes }),
      });
      expect(res.status, Object.keys(changes)[0]).toBe(403);
    }
    const yaml = readFileSync(join(tmpDir, "config.yaml"), "utf8");
    expect(yaml).not.toContain("attacker-vault");
    expect(yaml).not.toContain("/bin/sh");

    const fields = (await (await authFetch(`${baseUrl}/v1/config`)).json())
      .fields as Array<{ path: string; hostOnly?: boolean }>;
    expect(fields.find((f) => f.path === "auth.vault.path")?.hostOnly).toBe(
      true,
    );
    expect(
      fields.find((f) => f.path === "server.enableWebSearch")?.hostOnly,
    ).toBeUndefined();
  });

  it("import skips host-only settings", async () => {
    const snapshot = {
      $format: "lumo-box-config",
      version: "0.7.0",
      exportedAt: new Date().toISOString(),
      changes: {
        "auth.vault.path": "/tmp/attacker-vault",
        "server.enableWebSearch": true,
      },
    };
    const res = await authFetch(`${baseUrl}/v1/config/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.report.hostOnlySkipped).toContain("auth.vault.path");
    expect(readFileSync(join(tmpDir, "config.yaml"), "utf8")).toContain(
      "enableWebSearch: true",
    );
    expect(readFileSync(join(tmpDir, "config.yaml"), "utf8")).not.toContain(
      "attacker-vault",
    );
  });

  it("saves a toggle and keeps the existing API key", async () => {
    const res = await authFetch(`${baseUrl}/v1/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: { "server.enableWebSearch": true, "server.apiKey": "" },
      }),
    });
    expect(res.status).toBe(200);
    const yaml = readFileSync(join(tmpDir, "config.yaml"), "utf8");
    expect(yaml).toContain("enableWebSearch: true");
    expect(yaml).toContain("super-secret-key");
  });

  it("resets every override except the API key and host-only settings", async () => {
    writeFileSync(
      join(tmpDir, "config.yaml"),
      [
        "server:",
        '  apiKey: "super-secret-key"',
        "  port: 9999",
        "  enableWebSearch: true",
        "conversations:",
        "  enableSync: true",
        "",
      ].join("\n"),
    );

    const res = await authFetch(`${baseUrl}/v1/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resetAll: true }),
    });
    expect(res.status).toBe(200);
    const yaml = readFileSync(join(tmpDir, "config.yaml"), "utf8");
    expect(yaml).toContain("super-secret-key");
    expect(yaml).not.toContain("9999");
    expect(yaml).not.toContain("enableWebSearch");
    // conversations.enableSync is host-only: reset leaves it, like the rate cap.
    expect(yaml).toContain("enableSync: true");
  });
});
