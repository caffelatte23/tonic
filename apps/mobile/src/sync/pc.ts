import {
  parseHello,
  parsePairResponse,
  pcHost,
  proofInput,
  type Pairing,
  type PairingOffer,
  type PairRequest,
  type PhoneStorage,
} from '@tonic/core/sync';
import * as Crypto from 'expo-crypto';
import { Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';

const pairingKey = 'pairing';

/** The PC this phone paired with, kept with its token in the Android keystore. */
export async function loadPairing(): Promise<Pairing | null> {
  const text = await SecureStore.getItemAsync(pairingKey);
  try {
    return text ? (JSON.parse(text) as Pairing) : null;
  } catch {
    return null;
  }
}

/** Android 17 (API 37) asks before an app reaches devices on the LAN; earlier versions always allow it. */
export async function allowLocalNetwork() {
  if (Platform.OS !== 'android' || Platform.Version < 37) return true;
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_LOCAL_NETWORK,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

const v1 = ({ host, port }: { host: string; port: number }) =>
  `http://${host}:${port}/v1`;

// fetch waits as long as the OS does for an address that no longer answers
async function request(url: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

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
  const pairing: Pairing = {
    pcId: answer.pcId,
    host: offer.host,
    port: offer.port,
    token: answer.token,
    pcName: answer.pcName,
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

/** Tells the PC how much room the phone has. A failure is only logged: the pairing works without it. */
export async function reportStorage(pairing: Pairing) {
  try {
    const body: PhoneStorage = {
      freeBytes: Paths.availableDiskSpace,
      totalBytes: Paths.totalDiskSpace,
      songBytes: 0,
    };
    const response = await request(`${v1(pairing)}/storage`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${pairing.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      console.warn(`[sync] storage report refused: ${response.status}`);
  } catch (error) {
    console.warn('[sync] storage report failed', error);
  }
}
