import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { emptySelection } from '@tonic/core';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  codeLifetimeMs,
  loadPairing,
  openPairing,
  type Pairing,
} from './pairing.ts';
import { syncApp, type SyncHost } from './server.ts';

import type { PairResponse } from '@tonic/core/sync';

// what the phone sends; Hono's JSON validator reads a body only under this content type
const json = { 'content-type': 'application/json' };
/** No songs; server.test.ts covers the routes that send them. */
const host: SyncHost = {
  library: {
    view: () => ({ lastCheckedAt: null, roots: [], tracks: [], playlists: [] }),
    importPhonePlaylist: vi.fn<SyncHost['library']['importPhonePlaylist']>(),
    applyPlaylistEdit: () => ({ applied: false, dropped: 0 }),
    byHash: () => [],
    importUpload: async () => undefined,
    syncTracks: () => [],
    pathOf: () => undefined,
    hasCover: () => false,
    record: () => {},
  },
  coverPath: () => '',
  saveSelection: vi.fn<SyncHost['saveSelection']>(),
  selection: () => emptySelection,
  onPaired: () => {},
  onStorage: () => {},
  onProgress: () => {},
};
const names = (pairing: Pairing) => pairing.devices().map((d) => d.name);
const tempFile = () =>
  join(mkdtempSync(join(tmpdir(), 'tonic-pairing-')), 'pairing.json');

afterEach(() => {
  vi.useRealTimers();
});

describe('pairing code', () => {
  test('works once', () => {
    const pairing = openPairing(tempFile());
    const { code } = pairing.issueCode();
    const token = pairing.redeem(code, 'XQ-FS44');
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(pairing.redeem(code, 'XQ-FS44')).toBeNull();
    expect(names(pairing)).toEqual(['XQ-FS44']);
  });

  test('stops working when it expires', () => {
    vi.useFakeTimers();
    const pairing = openPairing(tempFile());
    const { code, expiresAt } = pairing.issueCode();
    expect(expiresAt - Date.now()).toBe(codeLifetimeMs);
    vi.setSystemTime(expiresAt);
    expect(pairing.redeem(code, 'XQ-FS44')).toBeNull();
    expect(names(pairing)).toEqual([]);
  });

  test('a phone that pairs again replaces its old token', () => {
    const pairing = openPairing(tempFile());
    const old = pairing.redeem(pairing.issueCode().code, 'XQ-FS44')!;
    const fresh = pairing.redeem(pairing.issueCode().code, 'XQ-FS44')!;
    expect(names(pairing)).toEqual(['XQ-FS44']);
    expect(pairing.authenticate(old)).toBe(false);
    expect(pairing.authenticate(fresh)).toBe(true);
  });

  test('an unpaired phone is forgotten, across a reload, until it pairs again', () => {
    const file = tempFile();
    const pairing = openPairing(file);
    const a = pairing.redeem(pairing.issueCode().code, 'A')!;
    const b = pairing.redeem(pairing.issueCode().code, 'B')!;
    pairing.unpair('A');
    expect(pairing.authenticate(a)).toBe(false);
    expect(pairing.authenticate(b)).toBe(true);
    expect(names(openPairing(file))).toEqual(['B']);
    const again = pairing.redeem(pairing.issueCode().code, 'A')!;
    expect(pairing.authenticate(again)).toBe(true);
    expect(names(pairing)).toEqual(['B', 'A']);
  });

  test('a new code replaces the one before it', () => {
    const pairing = openPairing(tempFile());
    const first = pairing.issueCode().code;
    const second = pairing.issueCode().code;
    expect(pairing.redeem(first, 'A')).toBeNull();
    expect(pairing.redeem(second, 'A')).not.toBeNull();
  });

  test('a wrong code or a bad device name does not use up the code', () => {
    const pairing = openPairing(tempFile());
    const { code } = pairing.issueCode();
    expect(pairing.redeem('wrong', 'A')).toBeNull();
    expect(pairing.redeem(code, '  ')).toBeNull();
    expect(pairing.redeem(code, 'x'.repeat(65))).toBeNull();
    expect(pairing.redeem(code, ' A ')).not.toBeNull();
    expect(names(pairing)).toEqual(['A']);
  });
});

describe('pairing.json', () => {
  test('a paired phone and the port survive a reload, and the token is not stored', () => {
    const file = tempFile();
    const before = openPairing(file);
    before.setPort(41234);
    const token = before.redeem(before.issueCode().code, 'XQ-FS44')!;

    const after = openPairing(file);
    expect(after.pcId).toBe(before.pcId);
    expect(after.port()).toBe(41234);
    expect(names(after)).toEqual(['XQ-FS44']);
    expect(after.authenticate(token)).toBe(true);
    expect(readFileSync(file, 'utf8')).not.toContain(token);
    expect(readdirSync(join(file, '..'))).toEqual(['pairing.json']);
  });

  test.each(['', '{', 'null', '{"pcId":"nope"}'])(
    'starts over from %j',
    (text) => {
      const file = tempFile();
      writeFileSync(file, text);
      expect(loadPairing(file)).toEqual({
        pcId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        port: null,
        devices: [],
      });
    },
  );
});

describe('the server', () => {
  const setup = () => {
    const pairing = openPairing(tempFile());
    const onPaired = vi.fn<() => void>();
    const app = syncApp(pairing, 'DESK', { ...host, onPaired });
    const pair = (body: unknown) =>
      app.request('/v1/pair', {
        method: 'POST',
        headers: json,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    return { pairing, onPaired, app, pair };
  };

  test('proves itself in hello to the phone it paired, anew for each nonce', async () => {
    const { pairing, onPaired, app, pair } = setup();
    const response = await pair({
      code: pairing.issueCode().code,
      deviceName: 'XQ-FS44',
    });
    expect(response.status).toBe(200);
    const { token, pcId, pcName } = (await response.json()) as PairResponse;
    expect({ pcId, pcName }).toEqual({ pcId: pairing.pcId, pcName: 'DESK' });
    expect(onPaired).toHaveBeenCalledOnce();

    const sha256 = (text: string) =>
      createHash('sha256').update(text).digest('hex');
    for (const nonce of ['nonce-0000000001', 'nonce-0000000002']) {
      const ok = await app.request(`/v1/hello?nonce=${nonce}`);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        protocol: 2,
        pcId,
        proofs: [sha256(`${nonce}.${sha256(token)}`)],
      });
    }
    expect((await app.request('/v1/hello')).status).toBe(400);
    expect((await app.request('/v1/hello?nonce=short')).status).toBe(400);
  });

  test('turns away a wrong code and a broken body', async () => {
    const { pairing, onPaired, pair } = setup();
    pairing.issueCode();
    expect((await pair({ code: 'wrong', deviceName: 'A' })).status).toBe(401);
    for (const body of ['"not an object"', '{', '']) {
      const response = await pair(body);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'invalid pairing code' });
    }
    expect(onPaired).not.toHaveBeenCalled();
  });

  test('hides unknown routes behind the token too', async () => {
    const { app } = setup();
    expect((await app.request('/v1/changes')).status).toBe(401);
    expect((await app.request('/')).status).toBe(401);
  });
});

describe('POST /v1/storage', () => {
  const storage = {
    freeBytes: 44_258_000_000,
    totalBytes: 128_000_000_000,
    songBytes: 3_000_000_000,
  };

  test('needs a paired token', async () => {
    const { pairing, onStorage, report } = setupStorage();
    pairing.redeem(pairing.issueCode().code, 'XQ-FS44');
    expect((await report(storage)).status).toBe(401);
    expect((await report(storage, 'Bearer wrong')).status).toBe(401);
    expect(onStorage).not.toHaveBeenCalled();
    expect(pairing.devices()[0]!.storage).toBeNull();
  });

  test('turns away a body that is not a storage report', async () => {
    const { pairing, onStorage, report } = setupStorage();
    const auth = `Bearer ${pairing.redeem(pairing.issueCode().code, 'A')!}`;
    for (const body of [
      'nope',
      '{',
      {},
      { freeBytes: 2, totalBytes: 1 },
      { freeBytes: -1, totalBytes: 1 },
    ]) {
      const response = await report(body, auth);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: 'wants freeBytes and totalBytes',
      });
    }
    expect(onStorage).not.toHaveBeenCalled();
    expect(pairing.devices()[0]!.storage).toBeNull();
  });

  test('keeps the report on the phone that sent it, across a reload', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
    const { file, pairing, onStorage, report } = setupStorage();
    const a = pairing.redeem(pairing.issueCode().code, 'A')!;
    pairing.redeem(pairing.issueCode().code, 'B');
    expect((await report(storage, `Bearer ${a}`)).status).toBe(204);
    expect(onStorage).toHaveBeenCalledOnce();

    const expected = [
      { name: 'A', storage: { ...storage, at: 1_800_000_000_000 } },
      { name: 'B', storage: null },
    ];
    expect(pairing.devices()).toEqual(expected);
    expect(openPairing(file).devices()).toEqual(expected);
  });

  test('a stored report that does not read is dropped, the phone stays paired', () => {
    const file = tempFile();
    const pairing = openPairing(file);
    pairing.redeem(pairing.issueCode().code, 'A');
    const json = JSON.parse(readFileSync(file, 'utf8'));
    json.devices[0].storage = { freeBytes: 'x', totalBytes: 1, at: 1 };
    writeFileSync(file, JSON.stringify(json));
    expect(openPairing(file).devices()).toEqual([{ name: 'A', storage: null }]);
  });
});

function setupStorage() {
  const file = tempFile();
  const pairing = openPairing(file);
  const onStorage = vi.fn<() => void>();
  const app = syncApp(pairing, 'DESK', { ...host, onStorage });
  const report = (body: unknown, authorization?: string) =>
    app.request('/v1/storage', {
      method: 'POST',
      headers: authorization ? { ...json, authorization } : json,
      body: body === '{' ? body : JSON.stringify(body),
    });
  return { file, pairing, onStorage, report };
}
