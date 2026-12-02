import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { codeLifetimeMs, loadPairing, openPairing } from './pairing.ts';
import { syncApp } from './server.ts';

import type { PairResponse } from '@tonic/core/sync';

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
    expect(pairing.devices()).toEqual(['XQ-FS44']);
  });

  test('stops working when it expires', () => {
    vi.useFakeTimers();
    const pairing = openPairing(tempFile());
    const { code, expiresAt } = pairing.issueCode();
    expect(expiresAt - Date.now()).toBe(codeLifetimeMs);
    vi.setSystemTime(expiresAt);
    expect(pairing.redeem(code, 'XQ-FS44')).toBeNull();
    expect(pairing.devices()).toEqual([]);
  });

  test('a phone that pairs again replaces its old token', () => {
    const pairing = openPairing(tempFile());
    const old = pairing.redeem(pairing.issueCode().code, 'XQ-FS44')!;
    const fresh = pairing.redeem(pairing.issueCode().code, 'XQ-FS44')!;
    expect(pairing.devices()).toEqual(['XQ-FS44']);
    expect(pairing.authenticate(old)).toBe(false);
    expect(pairing.authenticate(fresh)).toBe(true);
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
    expect(pairing.devices()).toEqual(['A']);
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
    expect(after.devices()).toEqual(['XQ-FS44']);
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
    const app = syncApp(pairing, 'DESK', onPaired);
    const pair = (body: unknown) =>
      app.request('/v1/pair', { method: 'POST', body: JSON.stringify(body) });
    const hello = (authorization?: string) =>
      app.request('/v1/hello', {
        headers: authorization ? { authorization } : {},
      });
    return { pairing, onPaired, app, pair, hello };
  };

  test('answers hello only with a paired token', async () => {
    const { pairing, onPaired, pair, hello } = setup();
    const response = await pair({
      code: pairing.issueCode().code,
      deviceName: 'XQ-FS44',
    });
    expect(response.status).toBe(200);
    const { token, pcId, pcName } = (await response.json()) as PairResponse;
    expect({ pcId, pcName }).toEqual({ pcId: pairing.pcId, pcName: 'DESK' });
    expect(onPaired).toHaveBeenCalledOnce();

    expect((await hello()).status).toBe(401);
    expect((await hello(`Bearer ${token}x`)).status).toBe(401);
    expect((await hello(token)).status).toBe(401);
    const ok = await hello(`Bearer ${token}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ pcId, pcName: 'DESK', protocol: 1 });
  });

  test('turns away a wrong code and a broken body', async () => {
    const { pairing, onPaired, pair } = setup();
    pairing.issueCode();
    expect((await pair({ code: 'wrong', deviceName: 'A' })).status).toBe(401);
    expect((await pair('not an object')).status).toBe(401);
    expect(onPaired).not.toHaveBeenCalled();
  });

  test('hides unknown routes behind the token too', async () => {
    const { app } = setup();
    expect((await app.request('/v1/changes')).status).toBe(401);
    expect((await app.request('/')).status).toBe(401);
  });
});
