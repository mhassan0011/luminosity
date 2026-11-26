/**
 * Fork hardening: desktop sign-in with sync off never decrypts the mailbox
 * password, never fetches or generates PGP keys, and writes only tokens.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => ({
  enableSync: false,
  written: [] as unknown[],
  fetchKeys: vi.fn(),
  generateLocalKeys: vi.fn(),
}));

vi.mock("../../src/app/config.js", async (orig) => ({
  ...(await orig<typeof import("../../src/app/config.js")>()),
  getConversationsConfig: () => ({ enableSync: h.enableSync }),
}));
vi.mock("../../src/auth/vault/index.js", () => ({
  configuredVault: () => ({ vaultPath: "unused", keyConfig: {} }),
  writeVault: async (_path: string, tokens: unknown) => {
    h.written.push(tokens);
  },
}));
vi.mock("../../src/auth/fetch-keys.js", () => ({ fetchKeys: h.fetchKeys }));
vi.mock("../../src/auth/key-generator.js", () => ({
  generateLocalKeys: h.generateLocalKeys,
}));
vi.mock("../../src/auth/api-factory.js", () => ({
  createProtonApi: () => () => {
    throw new Error("no network in tests");
  },
}));

import { forkTokens } from "../../src/auth/desktop-login.js";

const FORK = {
  UID: "uid-1",
  AccessToken: "access-1",
  RefreshToken: "refresh-1",
  // Not a valid encrypted blob: with sync off it must never be decrypted.
  Payload: "not-a-real-blob",
};

describe("fork: desktop sign-in without sync", () => {
  beforeEach(() => {
    h.written.length = 0;
    h.fetchKeys.mockReset();
    h.generateLocalKeys.mockReset();
  });

  it("stores only tokens and touches no mail keys", async () => {
    h.enableSync = false;
    const tokens = await forkTokens(FORK, Buffer.alloc(32));
    expect(h.fetchKeys).not.toHaveBeenCalled();
    expect(h.generateLocalKeys).not.toHaveBeenCalled();
    expect(h.written).toHaveLength(1);
    const stored = h.written[0] as Record<string, unknown>;
    expect(stored).toMatchObject({
      method: "login",
      uid: "uid-1",
      accessToken: "access-1",
      refreshToken: "refresh-1",
    });
    for (const t of [stored, tokens as unknown as Record<string, unknown>]) {
      expect(t.keyPassword).toBeUndefined();
      expect(t.userKeys).toBeUndefined();
      expect(t.masterKeys).toBeUndefined();
    }
  });

  it("with sync on it does need the mailbox password (blob is decrypted)", async () => {
    h.enableSync = true;
    await expect(forkTokens(FORK, Buffer.alloc(32))).rejects.toThrow();
    expect(h.written).toHaveLength(0);
  });

  it("still rejects an incomplete fork response", async () => {
    h.enableSync = false;
    await expect(
      forkTokens({ ...FORK, RefreshToken: "" }, Buffer.alloc(32)),
    ).rejects.toThrow("incomplete");
  });
});
