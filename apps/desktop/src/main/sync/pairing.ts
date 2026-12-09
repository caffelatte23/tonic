import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { readFileSync } from 'node:fs';

import { parseOrNull } from '@tonic/core';
import {
  pcId,
  phoneStorage,
  proofInput,
  type DeviceToken,
  type PcId,
  type PhoneStorage,
} from '@tonic/core/sync';
import * as v from 'valibot';

import { saveJson } from '../save-json.ts';

/**
 * A paired phone. Only the token's sha256 is kept, so pairing.json alone cannot talk to the PC. `storage` is
 * absent until the phone first reports it; a stored report that does not read is dropped, not the device.
 */
const device = v.object({
  name: v.string(),
  tokenHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  pairedAt: v.number(),
  storage: v.fallback(
    v.optional(v.intersect([phoneStorage, v.object({ at: v.number() })])),
    undefined,
  ),
});
export type Device = v.InferOutput<typeof device>;

/**
 * pairing.json. `port` is chosen on the first start and kept, so a paired phone finds the PC again. Anything but
 * the PC id that does not read falls back: no port, and only the devices that read.
 */
const pairingFile = v.object({
  pcId,
  port: v.fallback(v.nullable(v.pipe(v.number(), v.integer())), null),
  devices: v.fallback(
    v.pipe(
      v.array(v.unknown()),
      v.transform((list) => list.flatMap((d) => parseOrNull(device, d) ?? [])),
    ),
    [],
  ),
});
export type PairingFile = v.InferOutput<typeof pairingFile>;

export const codeLifetimeMs = 5 * 60_000;

const sha256 = (text: string) => createHash('sha256').update(text).digest();
const sameHash = (a: Buffer, b: Buffer) =>
  a.length === b.length && timingSafeEqual(a, b);

/** Missing or corrupt starts over with a new PC id, which makes every phone pair again. */
export function loadPairing(file: string): PairingFile {
  try {
    const stored = parseOrNull(
      pairingFile,
      JSON.parse(readFileSync(file, 'utf8')),
    );
    if (stored) return stored;
  } catch {}
  return { pcId: randomUUID() as PcId, port: null, devices: [] };
}

export const savePairing = (file: string, pairing: PairingFile) =>
  saveJson(file, pairing);

/** pairing.json plus the one pairing code on screen, which lives only in memory. */
export function openPairing(file: string) {
  const state = loadPairing(file);
  let code: { hash: Buffer; expiresAt: number } | null = null;
  const save = () => savePairing(file, state);
  const deviceOf = (token: string) => {
    const hash = sha256(token);
    return state.devices.find((device) =>
      sameHash(hash, Buffer.from(device.tokenHash, 'hex')),
    );
  };

  return {
    pcId: state.pcId,
    port: () => state.port,
    setPort(port: number) {
      state.port = port;
      save();
    },
    /** Each paired phone with its latest storage report, if any. */
    devices: () =>
      state.devices.map(({ name, storage }) => ({
        name,
        storage: storage ?? null,
      })),

    /** A fresh code replaces the one before it. */
    issueCode() {
      const value = randomBytes(16).toString('base64url');
      code = { hash: sha256(value), expiresAt: Date.now() + codeLifetimeMs };
      return { code: value, expiresAt: code.expiresAt };
    },

    /** Trades a live code for a new device token; the code works once. Null for a wrong, used or expired code. */
    redeem(offered: string, deviceName: string): DeviceToken | null {
      const name = deviceName.trim();
      if (
        !code ||
        Date.now() >= code.expiresAt ||
        !sameHash(sha256(offered), code.hash) ||
        name.length === 0 ||
        name.length > 64
      ) {
        return null;
      }
      code = null;
      const token = randomBytes(32).toString('base64url') as DeviceToken;
      // a phone that pairs again (it lost its token, or the PC moved) replaces its old entry
      state.devices = state.devices.filter((device) => device.name !== name);
      state.devices.push({
        name,
        tokenHash: sha256(token).toString('hex'),
        pairedAt: Date.now(),
      });
      save();
      return token;
    },

    /** Forgets the phone named `name`: its token stops working, and it must pair again to sync. */
    unpair(name: string) {
      state.devices = state.devices.filter((device) => device.name !== name);
      save();
    },

    /** Whether `token` belongs to a paired phone. */
    authenticate: (token: string) => deviceOf(token) !== undefined,

    /** The paired phone's name. */
    nameOf: (token: string) => deviceOf(token)?.name,

    /** Shows each paired phone that this is its PC, without the token itself. */
    proofs: (nonce: string) =>
      state.devices.map(({ tokenHash }) =>
        sha256(proofInput(nonce, tokenHash)).toString('hex'),
      ),

    /** Keeps the storage the phone with `token` reported, stamped with when the PC heard it. */
    reportStorage(token: string, storage: PhoneStorage) {
      const device = deviceOf(token);
      if (!device) return;
      device.storage = { ...storage, at: Date.now() };
      save();
    },
  };
}

export type Pairing = ReturnType<typeof openPairing>;
