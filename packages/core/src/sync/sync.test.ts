import { describe, expect, test } from 'vitest';

import {
  pairingUrl,
  parseHello,
  parsePairingOffer,
  parsePairResponse,
  parsePhoneStorage,
  type PairingOffer,
  type PcId,
} from './index.ts';

const now = 1_800_000_000_000;
const offer: PairingOffer = {
  v: 1,
  pcId: '0b7e2c4a-1f3d-4e5f-8a9b-0c1d2e3f4a5b' as PcId,
  host: '192.168.150.102',
  port: 41234,
  code: 'Zm9vYmFyYmF6_-qux',
  expiresAt: now + 300_000,
};
const url = pairingUrl(offer);

describe('parsePairingOffer', () => {
  test('reads back the URL the PC puts in the QR code', () => {
    expect(url).toMatch(/^tonic:\/\/pair\?/);
    expect(parsePairingOffer(url, now)).toEqual(offer);
  });

  test('accepts the parameters in any order, and a host name', () => {
    expect(
      parsePairingOffer(
        `tonic://pair?code=${offer.code}&exp=${offer.expiresAt}&port=80&host=my-pc.local&pc=${offer.pcId}&v=1`,
        now,
      ),
    ).toEqual({ ...offer, host: 'my-pc.local', port: 80 });
  });

  test.each([
    ['another scheme', url.replace('tonic:', 'https:')],
    ['another route', url.replace('//pair', '//play')],
    ['another version', url.replace('v=1', 'v=2')],
    ['no version', url.replace('v=1&', '')],
    ['a bad pc id', url.replace(offer.pcId, 'not-a-uuid')],
    ['no host', url.replace(`host=${offer.host}`, 'host=')],
    ['a host with a path', url.replace(offer.host, 'evil.com/x')],
    ['port 0', url.replace('port=41234', 'port=0')],
    ['port 65536', url.replace('port=41234', 'port=65536')],
    ['a port that is not a number', url.replace('port=41234', 'port=8e3')],
    ['no code', url.replace(`code=${offer.code}`, 'code=')],
    ['a code with spaces', url.replace(offer.code, 'a%20b')],
    ['no expiry', url.replace(/&exp=\d+/, '')],
    ['an empty string', ''],
    ['no query', 'tonic://pair?'],
  ])('rejects %s', (_, broken) => {
    expect(parsePairingOffer(broken, now)).toBeNull();
  });

  test('rejects an offer once it expires', () => {
    expect(parsePairingOffer(url, offer.expiresAt - 1)).toEqual(offer);
    expect(parsePairingOffer(url, offer.expiresAt)).toBeNull();
  });
});

describe('responses from the PC', () => {
  test('parsePairResponse takes a token, the pc id and its name', () => {
    const response = { token: 'abc_-1', pcId: offer.pcId, pcName: 'DESK' };
    expect(parsePairResponse(response)).toEqual(response);
    expect(parsePairResponse({ ...response, token: 'a b' })).toBeNull();
    expect(parsePairResponse({ ...response, pcName: '' })).toBeNull();
    expect(parsePairResponse(null)).toBeNull();
  });

  test('parseHello takes only protocol 1', () => {
    const hello = { pcId: offer.pcId, pcName: 'DESK', protocol: 1 };
    expect(parseHello(hello)).toEqual(hello);
    expect(parseHello({ ...hello, protocol: 2 })).toBeNull();
    expect(parseHello({ ...hello, pcId: 'x' })).toBeNull();
    expect(parseHello('nope')).toBeNull();
  });
});

describe('parsePhoneStorage', () => {
  test('reads the byte counts the phone sends', () => {
    const storage = { freeBytes: 44_258_000_000, totalBytes: 128_000_000_000 };
    expect(parsePhoneStorage(storage)).toEqual(storage);
    expect(parsePhoneStorage({ freeBytes: 0, totalBytes: 0 })).toEqual({
      freeBytes: 0,
      totalBytes: 0,
    });
  });

  test.each([
    null,
    'x',
    {},
    { freeBytes: 1 },
    { freeBytes: -1, totalBytes: 10 },
    { freeBytes: 1.5, totalBytes: 10 },
    { freeBytes: '1', totalBytes: 10 },
    { freeBytes: 11, totalBytes: 10 },
    { freeBytes: 1, totalBytes: 2 ** 60 },
  ])('rejects %j', (value) => {
    expect(parsePhoneStorage(value)).toBeNull();
  });
});
