import {
  parseEditReceipt,
  parsePlaylistReceipt,
  type PlaylistEdit,
  type PhonePlaylist,
  parseHashIds,
  parseUploaded,
  type ContentHash,
  parseHello,
  formatOf,
  type UploadInfo,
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
  type SongTags,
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
import { pairingKey, readSavedPairing } from '@/sync/saved-pairing';

import type { PhoneSong } from '@/library/phone-music';
import type { PlaylistSong, playlistEdits } from '@/library/schema';
import type { StorageLocation, StorageVolume } from '@/library/storage-volume';

type StoredEdit = Pick<
  typeof playlistEdits.$inferSelect,
  'id' | 'playlistId' | 'before' | 'after'
>;

const maxLanAddresses = 8;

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

export async function downloadCover(
  pc: Pairing,
  id: CoverId,
  location: StorageLocation = 'internal',
) {
  const image = await readResponse(
    `${v1(pc)}/covers/${id}`,
    { headers: bearer(pc) },
    async (response) => {
      const size = Number(response.headers.get('content-length'));
      if (!response.ok || !Number.isSafeInteger(size) || size <= 0) return null;
      return { bytes: new Uint8Array(await response.arrayBuffer()), size };
    },
  );
  return image ? saveCover(id, image.bytes, image.size, location) : false;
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
export async function reportStorage(
  pairing: Pairing,
  disk: () => StorageVolume | Promise<StorageVolume> = () => ({
    freeBytes: Paths.availableDiskSpace,
    totalBytes: Paths.totalDiskSpace,
  }),
) {
  try {
    const body: PhoneStorage = {
      ...(await disk()),
      songBytes: (await songTotals()).bytes,
    };
    const response = await post(pairing, 'storage', body);
    if (!response.ok)
      console.warn(`[sync] storage report refused: ${response.status}`);
  } catch (error) {
    console.warn('[sync] storage report failed', error);
  }
}

export async function missingOnPc(pc: Pairing, songs: PhoneSong[]) {
  const supported = songs.filter(
    (song) => song.fileName?.includes('.') && formatOf(song.fileName),
  );
  const missing: PhoneSong[] = [];
  for (let i = 0; i < supported.length; i += 2000) {
    const batch = supported.slice(i, i + 2000);
    const response = await post(
      pc,
      'phone-tracks',
      batch.map(
        ({
          title,
          artist,
          album,
          albumArtist,
          trackNo,
          discNo,
          durationMs,
          missingTitle,
        }) => ({
          title,
          artist,
          album,
          albumArtist,
          trackNo,
          discNo,
          durationMs,
          missingTitle,
        }),
      ),
    );
    if (response.status === 404)
      return 'PC の Tonic を更新すると曲を送れます。';
    if (response.status === 409) return 'PC で音楽フォルダを追加してください。';
    const flags: unknown = response.ok ? await response.json() : null;
    if (
      !Array.isArray(flags) ||
      flags.length !== batch.length ||
      !flags.every((flag) => typeof flag === 'boolean')
    )
      throw new Error('Invalid song comparison');
    missing.push(...batch.filter((_, index) => flags[index]));
  }
  return missing;
}

export async function phoneTrackIds(pc: Pairing, keys: string[]) {
  const response = await post(
    pc,
    'phone-track-ids',
    keys.map((key) => JSON.parse(key)),
  );
  if (response.status === 404) return null;
  const ids = response.ok ? parseHashIds(await response.json()) : null;
  if (!ids || ids.length !== keys.length)
    throw new Error('Invalid phone track response');
  return ids;
}

export function idsByHash(pc: Pairing, hashes: string[]) {
  return readResponse(
    v1(pc) + '/track-by-hash',
    {
      method: 'POST',
      headers: { ...bearer(pc), 'content-type': 'application/json' },
      body: JSON.stringify({ hashes }),
    },
    async (response) => {
      const ids = response.ok ? parseHashIds(await response.json()) : null;
      if (!ids || ids.length !== hashes.length)
        throw new Error('Invalid hash response');
      return ids;
    },
    30000,
  );
}
export async function uploadSong(
  pc: Pairing,
  song: PhoneSong,
  signal: AbortSignal,
  digest?: ContentHash,
) {
  const { fileName, artist, albumArtist, album, size, uri } = song;
  if (!fileName || signal.aborted) throw new Error('Upload unavailable');
  const info: UploadInfo = {
    fileName,
    artist,
    albumArtist,
    album,
    size,
    sha256: digest,
  };
  const xhr = new XMLHttpRequest();
  xhr.open('POST', v1(pc) + '/upload');
  xhr.setRequestHeader('authorization', bearer(pc).authorization);
  xhr.setRequestHeader('content-type', 'application/octet-stream');
  xhr.setRequestHeader(
    'x-tonic-song',
    encodeURIComponent(JSON.stringify(info)),
  );
  const abort = () => xhr.abort();
  signal.addEventListener('abort', abort);
  try {
    return await new Promise<TrackId | undefined>((resolve, reject) => {
      const fail = () => reject(new Error('Upload failed'));
      xhr.onload = () => {
        if (xhr.status === 204 && !digest) return resolve(undefined);
        try {
          const result =
            xhr.status === 200 && parseUploaded(JSON.parse(xhr.responseText));
          if (result) resolve(result.id);
          else fail();
        } catch {
          fail();
        }
      };
      xhr.onerror = fail;
      xhr.onabort = fail;
      xhr.ontimeout = fail;
      xhr.timeout = 300000;
      // React Native streams a URI request body from Android's ContentResolver.
      xhr.send({ uri });
    });
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export async function sendPlaylist(
  pc: Pairing,
  { id, name, songs }: PhonePlaylist,
) {
  const response = await post(pc, 'phone-playlist', { id, name, songs });
  if (response.status === 404) return null;
  const receipt = response.ok
    ? parsePlaylistReceipt(await response.json())
    : null;
  if (!receipt) throw new Error('Invalid playlist receipt');
  return receipt;
}

/** Null from a PC that does not know this route yet. */
export async function sendPlaylistEdit(
  pc: Pairing,
  { id, playlistId, before, after }: StoredEdit,
) {
  const songs = (list: PlaylistSong[]) =>
    list.map((song) =>
      typeof song === 'string' ? (JSON.parse(song) as SongTags) : song,
    );
  const edit: PlaylistEdit = {
    id,
    playlistId,
    before: songs(before),
    after: songs(after),
  };
  const response = await post(pc, 'playlist-edit', edit);
  if (response.status === 404) return null;
  const receipt = response.ok ? parseEditReceipt(await response.json()) : null;
  if (!receipt) throw new Error(`playlist edit refused: ${response.status}`);
  return receipt;
}
