import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import {
  isPcId,
  parsePhoneStorage,
  type DeviceToken,
  type PcId,
  type PhoneStorage,
} from '@tonic/core/sync';

import type { StorageReport } from '../../preload/bridge.ts';

/** A paired phone. Only the token's sha256 is kept, so pairing.json alone cannot talk to the PC. */
export type Device = {
  name: string;
  tokenHash: string;
  pairedAt: number;
  /** Absent until the phone first reports it. */
  storage?: StorageReport;
};
/** pairing.json. `port` is chosen on the first start and kept, so a paired phone finds the PC again. */
export type PairingFile = {
  pcId: PcId;
  port: number | null;
  devices: Device[];
};

export const codeLifetimeMs = 5 * 60_000;

const sha256 = (text: string) => createHash('sha256').update(text).digest();
const sameHash = (a: Buffer, b: Buffer) =>
  a.length === b.length && timingSafeEqual(a, b);

/** A device entry from the file, or null; a storage report that does not read is dropped, not the device. */
function parseDevice(value: unknown): Device | null {
  const { name, tokenHash, pairedAt, storage } = (value ?? {}) as Record<
    string,
    unknown
  >;
  if (
    typeof name !== 'string' ||
    typeof tokenHash !== 'string' ||
    !/^[0-9a-f]{64}$/.test(tokenHash) ||
    typeof pairedAt !== 'number'
  )
    return null;
  const report = parsePhoneStorage(storage);
  const at = (storage as { at?: unknown } | null)?.at;
  return report && typeof at === 'number'
    ? { name, tokenHash, pairedAt, storage: { ...report, at } }
    : { name, tokenHash, pairedAt };
}

/** Missing or corrupt starts over with a new PC id, which makes every phone pair again. */
export function loadPairing(file: string): PairingFile {
  try {
    const { pcId, port, devices } = JSON.parse(readFileSync(file, 'utf8'));
    if (isPcId(pcId)) {
      return {
        pcId,
        port: Number.isInteger(port) ? port : null,
        devices: Array.isArray(devices)
          ? devices.flatMap((device) => parseDevice(device) ?? [])
          : [],
      };
    }
  } catch {}
  return { pcId: randomUUID() as PcId, port: null, devices: [] };
}

/** Same temp-file-then-rename as settings.json: a crash mid-write never leaves a half file. */
export function savePairing(file: string, pairing: PairingFile) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(pairing));
  renameSync(`${file}.tmp`, file);
}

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

    /** Whether `token` belongs to a paired phone. */
    authenticate: (token: string) => deviceOf(token) !== undefined,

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
