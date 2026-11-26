/**
 * Fork hardening: every route needs the API key, also from this machine.
 * Upstream let loopback requests reach these paths with no key.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import type { Server } from "http";
import {
  createUiLoginRouter,
  setupAuthMiddleware,
} from "../../src/api/middleware.js";
import { listen, closeServer } from "../helpers/listen.js";

const KEY = "fork-test-key-not-secret-0123456789";

const FORMERLY_OPEN: Array<[string, string]> = [
  ["GET", "/health"],
  ["GET", "/metrics"],
  ["GET", "/auth"],
  ["GET", "/auth/status"],
  ["POST", "/auth/desktop/start"],
  ["GET", "/config"],
  ["GET", "/v1/config"],
  ["PUT", "/v1/config"],
  ["GET", "/v1/config/export"],
  ["GET", "/v1/config/export?secrets=true"],
  ["POST", "/v1/config/import"],
  ["POST", "/v1/restart"],
  ["POST", "/v1/shutdown"],
  ["GET", "/logs"],
  ["GET", "/v1/logs"],
  ["GET", "/v1/models"],
  ["POST", "/v1/chat/completions"],
  ["POST", "/v1/responses"],
  ["POST", "/v1/images/generations"],
  ["POST", "/v1/images/edits"],
];

describe("fork: API key on every route", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));
    app.use(setupAuthMiddleware(KEY));
    app.use(createUiLoginRouter(KEY));
    // Anything that gets past the middleware answers 200.
    app.use((_req, res) => res.status(200).json({ reached: true }));
    ({ server, baseUrl } = await listen(app));
  });

  afterAll(async () => {
    await closeServer(server);
  });

  it.each(FORMERLY_OPEN)(
    "%s %s from this machine without a key is refused",
    async (method, path) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      expect(res.status).toBe(401);
      expect(await res.text()).not.toContain("reached");
    },
  );

  it.each(FORMERLY_OPEN)(
    "%s %s with the Bearer key gets through",
    async (method, path) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${KEY}`,
          "Content-Type": "application/json",
        },
        body: method === "GET" ? undefined : "{}",
      });
      expect(res.status).toBe(200);
    },
  );

  it("a wrong key is refused", async () => {
    const res = await fetch(`${baseUrl}/v1/config`, {
      headers: { Authorization: `Bearer ${KEY}x` },
    });
    expect(res.status).toBe(401);
  });

  it("a browser without a key is sent to the unlock page", async () => {
    const res = await fetch(`${baseUrl}/config`, {
      redirect: "manual",
      headers: { Accept: "text/html" },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/^\/ui-login\?next=/);
  });

  it("the unlock page itself stays open", async () => {
    const res = await fetch(`${baseUrl}/ui-login`);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("only open from the machine");
  });
});
