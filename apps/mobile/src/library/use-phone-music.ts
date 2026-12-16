import { requireNativeModule } from 'expo';
import Storage from 'expo-sqlite/kv-store';
import { useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

import { clearPhoneCovers, phoneCovers } from '@/library/native-covers';
import { off, readPhoneMusic, type Scan } from '@/library/phone-music';

const key = 'phone-music';
const permission =
  Number(Platform.Version) >= 33
    ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
    : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;

export function usePhoneMusic() {
  const [music, setMusic] = useState(off);
  const latest = useRef(off);
  const pending = useRef({ attempt: 0 });
  const asking = useRef(false);

  async function refresh(request: boolean) {
    if (asking.current) return;
    asking.current = request;
    const attempt = ++pending.current.attempt;
    const started = performance.now();
    const next = await readPhoneMusic(
      latest.current,
      async () =>
        request
          ? (await PermissionsAndroid.request(permission)) ===
            PermissionsAndroid.RESULTS.GRANTED
          : PermissionsAndroid.check(permission),
      (stamp) =>
        requireNativeModule<{
          read(previous: string | null): Promise<Scan | null>;
        }>('PhoneMusic').read(stamp),
    );
    if (request) asking.current = false;
    if (attempt !== pending.current.attempt) return;
    console.log(
      `[library] phone ${next.status} ${next.songs.length} songs ${Math.round(performance.now() - started)} ms`,
    );
    if (next.status === 'denied') Storage.removeItemSync(key);
    else if (request) Storage.setItemSync(key, 'all');
    if (next.status === 'denied') clearPhoneCovers();
    else if (next.songs !== latest.current.songs) phoneCovers.scanned();
    latest.current = next;
    setMusic(next);
  }

  useEffect(() => {
    const request = pending.current;
    const resume = () => {
      if (Storage.getItemSync(key) === 'all') void refresh(false);
    };
    resume();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') resume();
    });
    return () => {
      request.attempt++;
      subscription.remove();
    };
  }, []);

  function choose(enabled: boolean) {
    if (enabled) return void refresh(true);
    pending.current.attempt++;
    Storage.removeItemSync(key);
    clearPhoneCovers();
    latest.current = off;
    setMusic(off);
  }
  return { status: music.status, songs: music.songs, choose };
}
