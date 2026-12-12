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
const maxLanAddresses = 8;

type SavedPairing = Pairing | Pick<Pairing, 'legacyPcId'>;
let pairingWrite = Promise.resolve();
const rejectedAddresses = new WeakMap<Pairing, Set<string>>();

function writePairing<T>(update: () => Promise<T>): Promise<T> {
  const write = pairingWrite.then(update);
  pairingWrite = write.then(
    () => {},
    () => {},
  );
  return write;
}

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

export function forgetPairing() {
  return writePairing(async () => {
    const pairing = await loadPairing();
    if (!pairing) return;
    // Keep the owner of old songs and plays so pairing again can attribute them correctly.
    const legacyPcId =
      pairing.legacyPcId === undefined ? pairing.pcId : pairing.legacyPcId;
    await SecureStore.setItemAsync(pairingKey, JSON.stringify({ legacyPcId }));
  });
}

function updateLanAddresses(
  pc: Pairing,
  update: (previous: string[]) => string[],
) {
  return writePairing(async () => {
    const saved = await loadPairing();
    if (saved?.pcId !== pc.pcId || saved.token !== pc.token) return;
    const previous = saved.lanAddresses ?? [];
    const lanAddresses = update(previous);
    if (previous.join(',') === lanAddresses.join(',')) return;
    await SecureStore.setItemAsync(
      pairingKey,
      JSON.stringify({ ...saved, lanAddresses }),
    );
  }).catch((error: unknown) =>
    console.warn('[sync] PC addresses not kept', error),
  );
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
  return writePairing(async () => {
    const previous = await readSavedPairing();
    const legacyPcId =
      previous && 'legacyPcId' in previous
        ? (previous.legacyPcId ?? null)
        : previous && 'pcId' in previous
          ? previous.pcId
          : null;
    const lanAddresses =
      previous && 'pcId' in previous && previous.pcId === answer.pcId
        ? previous.lanAddresses
        : undefined;
    const pairing: Pairing = {
      pcId: answer.pcId,
      host: offer.host,
      port: offer.port,
      token: answer.token,
      pcName: answer.pcName,
      legacyPcId,
      ...(lanAddresses && { lanAddresses }),
    };
    await SecureStore.setItemAsync(pairingKey, JSON.stringify(pairing));
    return pairing;
  });
}

const sha256 = (text: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

/** Undefined when no Tonic PC answers. The request never sends the token. */
async function isPc(pairing: Pairing): Promise<boolean | undefined> {
  const nonce = Crypto.randomUUID();
  const answer = await readResponse(
    `${v1(pairing)}/hello?nonce=${nonce}`,
    {},
    async (response) =>
      response.ok ? parseHello(await response.json()) : null,
  );
  if (!answer) return undefined;
  if (answer.pcId !== undefined && answer.pcId !== pairing.pcId) return false;
  const proof = await sha256(proofInput(nonce, await sha256(pairing.token)));
  return answer.proofs.includes(proof);
}

/**
 * The pairing at the first address that answers as this PC, or null. Tries the
 * paired address, remembered LAN addresses, and mDNS concurrently.
 */
export async function findPc(pairing: Pairing): Promise<Pairing | null> {
  const started = performance.now();
  const remembered = pairing.lanAddresses ?? [];
  const rejected = new Set<string>();
  let found: Pairing | null = null;
  try {
    found = await Promise.any(
      [...new Set([pairing.host, pcHost(pairing.pcId), ...remembered])].map(
        async (host) => {
          const there = { ...pairing, host };
          const matches = await isPc(there);
          if (matches === false) {
            rejected.add(host);
            void updateLanAddresses(pairing, (previous) =>
              previous.filter((address) => address !== host),
            );
          }
          if (!matches) throw new Error('not the paired PC');
          return there;
        },
      ),
    );
  } catch {}
  if (found) rejectedAddresses.set(found, rejected);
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

/** The PC's selected songs and metadata for songs the phone already has. */
export async function syncSnapshot(
  pc: Pairing,
  heldTrackIds: readonly TrackId[],
): Promise<TrackList> {
  // a large library takes the PC a moment to list
  return readResponse(
    `${v1(pc)}/tracks`,
    {
      method: 'POST',
      headers: { ...bearer(pc), 'content-type': 'application/json' },
      body: JSON.stringify({ heldTrackIds }),
    },
    async (response) => {
      const list = response.ok ? parseTrackList(await response.json()) : null;
      if (!list) throw new Error(`no song list: ${response.status}`);
      return list;
    },
    30_000,
  );
}

export async function rememberPcAddresses(
  pc: Pairing,
  advertised: TrackList['lanAddresses'],
) {
  if (!advertised?.length) return;
  await updateLanAddresses(pc, (previous) => {
    const reached = advertised.includes(pc.host) ? [pc.host] : [];
    const rejected = rejectedAddresses.get(pc);
    return [...new Set([...reached, ...advertised, ...previous])]
      .filter((address) => !rejected?.has(address))
      .slice(0, maxLanAddresses);
  });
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
