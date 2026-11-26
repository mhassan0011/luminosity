import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

const sync = vi.hoisted(() => ({ enableSync: false }));
vi.mock('../../src/app/config.js', async (orig) => ({
  ...(await orig<typeof import('../../src/app/config.js')>()),
  getConversationsConfig: () => ({ enableSync: sync.enableSync }),
}));

import { writeVault, readVault } from '../../src/auth/vault/vault.js';
import { clearKeyCache } from '../../src/auth/vault/key-provider.js';
import type { StoredTokens } from '../../src/auth/types.js';

describe('writeVault mail keys', () => {
  let dir = '';
  afterEach(() => {
    clearKeyCache();
    rmSync(dir, { recursive: true, force: true });
  });

  async function roundTrip(enableSync: boolean) {
    sync.enableSync = enableSync;
    dir = mkdtempSync(join(tmpdir(), 'lumo-vault-keys-'));
    const keyFile = join(dir, 'vault-key');
    writeFileSync(keyFile, Buffer.alloc(32, 1), { mode: 0o600 });
    const keyConfig = {
      keychain: { service: 'lumo-box-test-no-such-service', account: 'vault-key' },
      keyFilePath: keyFile,
    };
    const tokens = {
      method: 'login', uid: 'u', accessToken: 'a', refreshToken: 'r',
      expiresAt: '2030-01-01T00:00:00Z', extractedAt: '2030-01-01T00:00:00Z',
      keyPassword: 'pw', userKeys: [{ ID: '1' }], masterKeys: [{ ID: '2' }],
    } as unknown as StoredTokens;
    const path = join(dir, 'vault.enc');
    await writeVault(path, tokens, keyConfig);
    return readVault(path, keyConfig);
  }

  it('stores mail keys when sync is on', async () => {
    const out = await roundTrip(true);
    expect(out.keyPassword).toBe('pw');
    expect(out.userKeys).toHaveLength(1);
    expect(out.masterKeys).toHaveLength(1);
  });

  it('drops mail keys when sync is off', async () => {
    const out = await roundTrip(false);
    expect(out.uid).toBe('u');
    expect(out).not.toHaveProperty('keyPassword');
    expect(out).not.toHaveProperty('userKeys');
    expect(out).not.toHaveProperty('masterKeys');
  });
});
