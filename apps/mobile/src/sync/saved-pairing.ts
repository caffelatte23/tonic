import * as SecureStore from 'expo-secure-store';

import type { Pairing } from '@tonic/core/sync';

export const pairingKey = 'pairing';

type SavedPairing = Pairing | Pick<Pairing, 'legacyPcId'>;

export async function readSavedPairing(): Promise<SavedPairing | null> {
  try {
    const text = await SecureStore.getItemAsync(pairingKey);
    const saved = text ? (JSON.parse(text) as SavedPairing) : null;
    return saved && typeof saved === 'object' ? saved : null;
  } catch {
    return null;
  }
}
