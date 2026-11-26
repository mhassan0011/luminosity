/**
 * Hard rate cap on every real POST to Lumo (host-only config `rateCap`).
 * Unlike the pacer (delays only) this keeps counts: a minimum gap and a
 * per-minute limit make the call wait; hourly, daily and image limits refuse
 * it with a RateCapError. Timestamps of the last 24 h persist in the data
 * dir, so a restart does not reset the day.
 */
import { chmodSync, existsSync } from "fs";
import { getRateCapConfig } from "../app/config.js";
import { readJsonFile, writeJsonFileAtomic } from "../app/json-file.js";
import { logger } from "../app/logger.js";
import { resolveDataPath } from "../app/paths.js";
import { IMAGE_TOOLS } from "./native-tools.js";
import type { ToolName } from "./types.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Thrown when a call would exceed an hourly, daily, image or queue limit. */
export class RateCapError extends Error {
  constructor(
    message: string,
    readonly retryAfterSec: number,
  ) {
    super(message);
    this.name = "RateCapError";
  }
}

interface CapState {
  calls: number[];
  images: number[];
}

let state: CapState | undefined;
let chain: Promise<unknown> = Promise.resolve();
let warnedDisabled = false;

// Tests must not sleep or touch the real data dir (same idea as the pacer).
const underTest = () => !!process.env.VITEST;
const filePath = () => resolveDataPath("rate-cap.json");

/** Forget all counts (tests). */
export function resetRateCap(): void {
  state = undefined;
  chain = Promise.resolve();
  warnedDisabled = false;
}

/** True when the call offers Lumo an image generate/edit tool. */
export const isImageCall = (tools: ToolName[]): boolean =>
  tools.some((t) => IMAGE_TOOLS.includes(t) && t !== "describe_image");

function load(now: number): CapState {
  if (state) return state;
  state = { calls: [], images: [] };
  if (underTest()) return state;
  const raw = readJsonFile<Partial<CapState> | null>(filePath(), null);
  if (raw && Array.isArray(raw.calls) && Array.isArray(raw.images)) {
    const keep = (a: unknown[]) =>
      a.filter((t): t is number => typeof t === "number" && now - t < DAY);
    state = { calls: keep(raw.calls), images: keep(raw.images) };
  } else if (existsSync(filePath())) {
    logger.warn(
      { path: filePath() },
      "Rate cap file unreadable; starting with empty counts",
    );
  }
  return state;
}

function save(): void {
  if (underTest() || !state) return;
  try {
    writeJsonFileAtomic(filePath(), state);
    chmodSync(filePath(), 0o600);
  } catch (error) {
    logger.warn({ error }, "Could not save rate cap counts");
  }
}

const within = (ts: number[], now: number, windowMs: number) =>
  ts.filter((t) => now - t < windowMs);

/** Throw when `ts` (ascending) already holds `limit` calls in the window. */
function refuseIfFull(
  ts: number[],
  now: number,
  windowMs: number,
  limit: number,
  what: string,
  setting: string,
): void {
  const recent = within(ts, now, windowMs);
  if (recent.length < limit) return;
  const freeAt = recent[recent.length - limit] + windowMs;
  const retryAfterSec = Math.max(1, Math.ceil((freeAt - now) / 1000));
  const wait =
    retryAfterSec >= 3600
      ? `${Math.ceil(retryAfterSec / 3600)} h`
      : retryAfterSec >= 60
        ? `${Math.ceil(retryAfterSec / 60)} min`
        : `${retryAfterSec} s`;
  throw new RateCapError(
    `Lumo rate cap reached: ${recent.length} ${what} (rateCap.${setting}). Next call allowed in ${wait}.`,
    retryAfterSec,
  );
}

async function acquire(image: boolean): Promise<void> {
  const cfg = getRateCapConfig();
  if (!cfg.enabled) {
    if (!warnedDisabled) {
      warnedDisabled = true;
      logger.warn(
        "rate cap disabled — Lumo may treat this as automated use",
      );
    }
    return;
  }
  for (;;) {
    const now = Date.now();
    const s = load(now);
    s.calls = within(s.calls, now, DAY);
    s.images = within(s.images, now, DAY);
    refuseIfFull(s.calls, now, DAY, cfg.perDay, "calls in the last 24 h", "perDay");
    refuseIfFull(s.calls, now, HOUR, cfg.perHour, "calls in the last hour", "perHour");
    if (image) {
      refuseIfFull(s.images, now, DAY, cfg.imagesPerDay, "image calls in the last 24 h", "imagesPerDay");
    }
    const last = s.calls[s.calls.length - 1];
    const gapWait = last === undefined ? 0 : last + cfg.minGapMs - now;
    const minute = within(s.calls, now, MINUTE);
    const minuteWait =
      minute.length >= cfg.perMinute
        ? minute[minute.length - cfg.perMinute] + MINUTE - now
        : 0;
    // Bounded so a clock set backwards cannot stall calls for hours.
    const waitMs = Math.max(
      Math.min(gapWait, cfg.minGapMs),
      Math.min(minuteWait, MINUTE),
      0,
    );
    if (waitMs === 0 || underTest()) {
      s.calls.push(now);
      if (image) s.images.push(now);
      save();
      return;
    }
    logger.info({ waitMs }, "Rate cap: waiting before the next call to Lumo");
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

/**
 * Take one slot before a real POST to Lumo. Waits for the minimum gap and the
 * per-minute limit; throws RateCapError for the hourly, daily and image
 * limits. Callers queue on a promise chain so two cannot take the last slot.
 */
export function acquireCapSlot(opts: { image: boolean }): Promise<void> {
  const run = chain.then(() => acquire(opts.image));
  chain = run.catch(() => undefined);
  return run;
}
