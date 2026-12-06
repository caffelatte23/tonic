import {
  parseHello,
  parsePairResponse,
  type Pairing,
  type PairingOffer,
  type PairRequest,
  type PhoneStorage,
} from '@tonic/core/sync';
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

/** Whether the paired PC still answers at its address, as itself and accepting this phone's token. */
export async function hello(pairing: Pairing) {
  const started = performance.now();
  try {
    const response = await request(`${v1(pairing)}/hello`, {
      headers: { authorization: `Bearer ${pairing.token}` },
    });
    const answer = response.ok ? parseHello(await response.json()) : null;
    return answer?.pcId === pairing.pcId;
  } catch {
    return false;
  } finally {
    // shows in logcat (ReactNativeJS), release builds included
    console.log(`[sync] hello ${Math.round(performance.now() - started)} ms`);
  }
}

/** Tells the PC how much room the phone has. A failure is only logged: the pairing works without it. */
export async function reportStorage(pairing: Pairing) {
  try {
    const body: PhoneStorage = {
      freeBytes: Paths.availableDiskSpace,
      totalBytes: Paths.totalDiskSpace,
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
