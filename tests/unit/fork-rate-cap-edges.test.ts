/**
 * Fork hardening: rate cap edge cases and the weak API key check.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const cfg = vi.hoisted(() => ({
  enabled: true,
  minGapMs: 0,
  perMinute: 1000,
  perHour: 1000,
  perDay: 1000,
  imagesPerDay: 1000,
  maxImagesPerRequest: 4,
  maxQueued: 10,
}));
const DEFAULTS = { ...cfg };
vi.mock("../../src/app/config.js", async (orig) => ({
  ...(await orig<typeof import("../../src/app/config.js")>()),
  getRateCapConfig: () => cfg,
}));

import {
  acquireCapSlot,
  RateCapError,
  resetRateCap,
} from "../../src/lumo-client/rate-cap.js";
import { isWeakApiKey } from "../../src/api/server.js";
import { isUiPath } from "../../src/api/access.js";

const take = (image = false) => acquireCapSlot({ image });
const T0 = new Date("2026-11-27T10:00:00Z").getTime();

describe("fork: rate cap edges", () => {
  beforeEach(() => {
    resetRateCap();
    Object.assign(cfg, DEFAULTS);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a refused call is not counted", async () => {
    cfg.perHour = 2;
    await take();
    await take();
    await expect(take()).rejects.toBeInstanceOf(RateCapError);
    await expect(take()).rejects.toBeInstanceOf(RateCapError);
    cfg.perHour = 3;
    await take(); // would fail if the refusals had been recorded
  });

  it("parallel callers cannot overshoot the limit", async () => {
    cfg.perDay = 3;
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => take()),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(3);
  });

  it("Retry-After points at when the oldest call leaves the window", async () => {
    cfg.perHour = 2;
    await take(); // 10:00
    vi.setSystemTime(T0 + 30 * 60_000);
    await take(); // 10:30
    vi.setSystemTime(T0 + 40 * 60_000);
    const err = (await take().catch((e) => e)) as RateCapError;
    expect(err).toBeInstanceOf(RateCapError);
    expect(err.retryAfterSec).toBe(20 * 60); // 10:00 call frees at 11:00
    expect(err.message).toContain("20 min");
  });

  it("the hourly window rolls: calls older than an hour free their slot", async () => {
    cfg.perHour = 1;
    await take();
    vi.setSystemTime(T0 + 60 * 60_000 + 1);
    await take();
  });

  it("the daily cap holds across hours", async () => {
    cfg.perDay = 2;
    await take();
    vi.setSystemTime(T0 + 5 * 3_600_000);
    await take();
    vi.setSystemTime(T0 + 10 * 3_600_000);
    const err = (await take().catch((e) => e)) as RateCapError;
    expect(err.message).toContain("rateCap.perDay");
    expect(err.retryAfterSec).toBe(14 * 3600);
  });

  it("image calls count toward the general caps too", async () => {
    cfg.perHour = 2;
    await take(true);
    await take(true);
    await expect(take(false)).rejects.toThrow("rateCap.perHour");
  });

  it("an image refusal does not use up a general slot", async () => {
    cfg.imagesPerDay = 1;
    cfg.perHour = 2;
    await take(true);
    await expect(take(true)).rejects.toThrow("rateCap.imagesPerDay");
    await take(false); // second general slot still free
  });
});

describe("fork: weak API key check", () => {
  it.each([
    ["your-secret-api-key-here", true],
    ["", true],
    ["x".repeat(23), true],
    ["x".repeat(24), false],
    ["k3Jx9mQ2vR7tY1wZ5pL8nB4cF6hD0sAe", false],
    ["test-only-key-not-secret-0123456789", true],
    ["my-example-key-for-the-readme-0001", true],
  ])("isWeakApiKey(%j) is %s", (key, weak) => {
    expect(isWeakApiKey(key)).toBe(weak);
  });

  it("allows the published example key only in mock mode", () => {
    expect(isWeakApiKey("test-only-key-not-secret-0123456789", true)).toBe(false);
  });
});

describe("fork: UI cookie paths", () => {
  it.each([
    ["/config", true],
    ["/auth/sign-in/start", true],
    ["/v1/config/export", true],
    ["/v1/shutdown", true],
    ["/v1/chat/completions", false],
    ["/v1/images/generations", false],
    ["/v1/responses", false],
    ["/v1/models", false],
    ["/metrics", false],
    ["/configs-evil", false],
  ])("isUiPath(%j) is %s", (path, ui) => {
    expect(isUiPath(path)).toBe(ui);
  });
});
