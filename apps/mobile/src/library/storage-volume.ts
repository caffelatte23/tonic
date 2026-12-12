import { requireOptionalNativeModule } from 'expo';
import { Directory, Paths } from 'expo-file-system';

export type StorageLocation = 'internal' | `sd:${string}`;
export type StorageVolume = { freeBytes: number; totalBytes: number };

const native = requireOptionalNativeModule<{
  sdVolume(): (StorageVolume & { id: string; uri: string }) | null;
  publish(partUri: string, finalUri: string): Promise<void>;
}>('SongStorage');

export const sdMissingMessage = 'SD カードが見つかりません';

export class SdMissing extends Error {
  constructor() {
    super(sdMissingMessage);
  }
}

export function sdVolume() {
  const volume = native?.sdVolume();
  if (!volume) return null;
  const location: StorageLocation = `sd:${volume.id}`;
  return { ...volume, location };
}

export function availableStorage(location: StorageLocation): StorageVolume {
  if (location === 'internal')
    return {
      freeBytes: Paths.availableDiskSpace,
      totalBytes: Paths.totalDiskSpace,
    };
  const sd = sdVolume();
  if (sd?.location !== location) throw new SdMissing();
  return sd;
}

export function requireStorage({
  location,
  source,
}: {
  location: StorageLocation;
  source: StorageLocation | null;
}) {
  availableStorage(location);
  if (source) availableStorage(source);
}

export function storageRoot(location: StorageLocation) {
  if (location === 'internal') return Paths.document;
  const sd = sdVolume();
  return sd?.location === location ? new Directory(sd.uri) : null;
}

export function publishFile(partUri: string, finalUri: string) {
  if (!native) throw new Error('SongStorage is unavailable');
  return native.publish(partUri, finalUri);
}
