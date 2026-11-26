import { describe, it, expect, vi, beforeEach } from "vitest";

const cfg = {
  enabled: true,
  minGapMs: 0,
  perMinute: 100,
  perHour: 3,
  perDay: 5,
  imagesPerDay: 1,
  maxImagesPerRequest: 4,
  maxQueued: 10,
};
vi.mock("../../src/app/config.js", () => ({ getRateCapConfig: () => cfg }));

import {
  acquireCapSlot,
  isImageCall,
  RateCapError,
  resetRateCap,
} from "../../src/lumo-client/rate-cap.js";

describe("rate cap", () => {
  beforeEach(() => {
    resetRateCap();
    Object.assign(cfg, { enabled: true, perHour: 3, perDay: 5 });
  });

  it("refuses past the hourly limit with a Retry-After", async () => {
    for (let i = 0; i < 3; i++) await acquireCapSlot({ image: false });
    const err = await acquireCapSlot({ image: false }).catch((e) => e);
    expect(err).toBeInstanceOf(RateCapError);
    expect(err.message).toContain("rateCap.perHour");
    expect(err.retryAfterSec).toBeGreaterThan(3500);
  });

  it("limits image calls separately", async () => {
    await acquireCapSlot({ image: true });
    await expect(acquireCapSlot({ image: true })).rejects.toThrow(
      "rateCap.imagesPerDay",
    );
    await acquireCapSlot({ image: false });
  });

  it("does nothing when disabled", async () => {
    cfg.enabled = false;
    for (let i = 0; i < 10; i++) await acquireCapSlot({ image: false });
  });

  it("flags only generate/edit as image calls", () => {
    expect(isImageCall(["generate_image"])).toBe(true);
    expect(isImageCall(["describe_image", "web_search"])).toBe(false);
  });
});
