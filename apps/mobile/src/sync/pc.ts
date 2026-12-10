import {
  parseHello,
  parsePairResponse,
  parseTrackList,
  pcHost,
  proofInput,
  type CoverId,
  type Pairing,
  type PairingOffer,
  type PairRequest,
  type PhoneStorage,
  type PlayReport,
  type SyncProgress,
  type TrackId,
  type TrackList,
} from '@tonic/core/sync';
import * as Crypto from 'expo-crypto';
import { Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';

import { saveCover } from '@/library/files';
import { songTotals } from '@/library/songs';

const pairingKey = 'pairing';

type SavedPairing = Pairing | Pick<Pairing, 'legacyPcId'>;

async function readSavedPairing(): Promise<SavedPairing | null> {
  const text = await SecureStore.getItemAsync(pairingKey);
  try {
    const saved = text ? (JSON.parse(text) as SavedPairing) : null;
    return saved && typeof saved === 'object' ? saved : null;
  } catch {
    return null;
  }
}

/** The PC this phone paired with, kept with its token in the Android keystore. */
export async function loadPairing(): Promise<Pairing | null> {
  const saved = await readSavedPairing();
  return saved && 'token' in saved ? saved : null;
}

export async function forgetPairing() {
  const pairing = await loadPairing();
  if (!pairing) return;
  // Keep the owner of old songs and plays so pairing again can attribute them correctly.
  const legacyPcId =
    pairing.legacyPcId === undefined ? pairing.pcId : pairing.legacyPcId;
  await SecureStore.setItemAsync(pairingKey, JSON.stringify({ legacyPcId }));
}

/** Android 17 (API 37) asks before an app reaches devices on the LAN; earlier versions always allow it. */
export const asksForLocalNetwork =
  Platform.OS === 'android' && Platform.Version >= 37;

export async function allowLocalNetwork() {
  if (!asksForLocalNetwork) return true;
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_LOCAL_NETWORK,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

const v1 = ({ host, port }: { host: string; port: number }) =>
  `http://${host}:${port}/v1`;

async function readResponse<T>(
  url: string,
  init: RequestInit,
  read: (response: Response) => T | Promise<T>,
  timeoutMs = 5000,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('PC request timed out'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      fetch(url, { ...init, signal: controller.signal }).then(read),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const request = (url: string, init: RequestInit = {}) =>
  readResponse(url, init, (response) => response);

/** Trades the offer's code for a token and keeps it. Null when the PC refused the code; throws when it could not be reached. */
export async function pair(offer: PairingOffer): Promise<Pairing | null> {
  const body: PairRequest = {
    code: offer.code,
    deviceName: Platform.OS === 'android' ? Platform.constants.Model : 'Phone',
  };
  const response = await request(`${v1(offer)}/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = response.ok ? parsePairResponse(await response.json()) : null;
  if (answer?.pcId !== offer.pcId) return null;
  const previous = await readSavedPairing();
  const legacyPcId =
    previous && 'legacyPcId' in previous
      ? (previous.legacyPcId ?? null)
      : previous && 'pcId' in previous
        ? previous.pcId
        : null;
  const pairing: Pairing = {
    pcId: answer.pcId,
    host: offer.host,
    port: offer.port,
    token: answer.token,
    pcName: answer.pcName,
    legacyPcId,
  };
  await SecureStore.setItemAsync(pairingKey, JSON.stringify(pairing));
  return pairing;
}

const sha256 = (text: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

/** Whether the paired PC is what answers at `pairing`'s address. Does not send the token. */
async function isPc(pairing: Pairing) {
  const nonce = Crypto.randomUUID();
  const response = await request(`${v1(pairing)}/hello?nonce=${nonce}`);
  const answer = response.ok ? parseHello(await response.json()) : null;
  const proof = await sha256(proofInput(nonce, await sha256(pairing.token)));
  return answer?.proofs.includes(proof) ?? false;
}

/**
 * The pairing at the address where the PC answers now, or null. Asks at the address it paired at and at its mDNS
 * name at once: the address goes stale when the PC's IP changes, and some networks drop mDNS.
 */
export async function findPc(pairing: Pairing): Promise<Pairing | null> {
  const started = performance.now();
  let found: Pairing | null = null;
  try {
    found = await Promise.any(
      [pairing.host, pcHost(pairing.pcId)].map(async (host) => {
        const there = { ...pairing, host };
        if (!(await isPc(there))) throw new Error('not the paired PC');
        return there;
      }),
    );
  } catch {}
  // shows in logcat (ReactNativeJS), release builds included
  console.log(
    `[sync] PC ${found ? `at ${found.host}` : 'not found'} ${Math.round(performance.now() - started)} ms`,
  );
  return found;
}

const bearer = ({ token }: Pairing) => ({ authorization: `Bearer ${token}` });

const post = (pc: Pairing, path: string, body: unknown) =>
  request(`${v1(pc)}/${path}`, {
    method: 'POST',
    headers: { ...bearer(pc), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** The PC's song list and any explicit removals. */
export async function syncSnapshot(pc: Pairing): Promise<TrackList> {
  // a large library takes the PC a moment to list
  return readResponse(
    `${v1(pc)}/tracks`,
    { headers: bearer(pc) },
    async (response) => {
      const list = response.ok ? parseTrackList(await response.json()) : null;
      if (!list) throw new Error(`no song list: ${response.status}`);
      return list;
    },
    30_000,
  );
}

export const songRequest = (pc: Pairing, id: TrackId) => ({
  url: `${v1(pc)}/files/${id}`,
  headers: bearer(pc),
});

export async function downloadCover(pc: Pairing, id: CoverId) {
  const image = await readResponse(
    `${v1(pc)}/covers/${id}`,
    { headers: bearer(pc) },
    async (response) => {
      const size = Number(response.headers.get('content-length'));
      if (!response.ok || !Number.isSafeInteger(size) || size <= 0) return null;
      return { bytes: new Uint8Array(await response.arrayBuffer()), size };
    },
  );
  return image ? saveCover(id, image.bytes, image.size) : false;
}

export async function reportProgress(pc: Pairing, progress: SyncProgress) {
  await post(pc, 'progress', progress);
}

/** Throws unless the PC confirmed that it stored them; one from before this route does not. */
export async function sendPlays(pc: Pairing, report: PlayReport) {
  const response = await post(pc, 'plays', report);
  if (!response.ok) throw new Error(`plays refused: ${response.status}`);
}

/** Tells the PC how much room the phone has. A failure is only logged: the pairing works without it. */
export async function reportStorage(pairing: Pairing) {
  try {
    const body: PhoneStorage = {
      freeBytes: Paths.availableDiskSpace,
      totalBytes: Paths.totalDiskSpace,
      songBytes: (await songTotals()).bytes,
    };
    const response = await post(pairing, 'storage', body);
    if (!response.ok)
      console.warn(`[sync] storage report refused: ${response.status}`);
  } catch (error) {
    console.warn('[sync] storage report failed', error);
  }
}
