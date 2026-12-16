import { requireNativeModule } from 'expo';
import Storage from 'expo-sqlite/kv-store';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

import { clearPhoneCovers, phoneCovers } from '@/library/native-covers';
import {
  parseChoice,
  selectedSongs,
  toggleFolder,
  type PhoneChoice,
} from '@/library/phone-folders';
import { off, readPhoneMusic, type Scan } from '@/library/phone-music';

const key = 'phone-music';
const permission =
  Number(Platform.Version) >= 33
    ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
    : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;

export function usePhoneMusic() {
  const [choice, setChoice] = useState(() =>
    parseChoice(Storage.getItemSync(key)),
  );
  function save(next: PhoneChoice) {
    Storage.setItemSync(key, JSON.stringify(next));
    setChoice(next);
  }
  const [music, setMusic] = useState(off);
  const latest = useRef(off);
  const pending = useRef({ attempt: 0 });
  const asking = useRef(false);

  async function refresh(mode?: 'all' | 'folders') {
    if (asking.current) return;
    asking.current = !!mode;
    const attempt = ++pending.current.attempt;
    const started = performance.now();
    const next = await readPhoneMusic(
      latest.current,
      async () =>
        mode
          ? (await PermissionsAndroid.request(permission)) ===
            PermissionsAndroid.RESULTS.GRANTED
          : PermissionsAndroid.check(permission),
      (stamp) =>
        requireNativeModule<{
          read(previous: string | null): Promise<Scan | null>;
        }>('PhoneMusic').read(stamp),
    );
    if (mode) asking.current = false;
    if (attempt !== pending.current.attempt) return;
    console.log(
      `[library] phone ${next.status} ${next.songs.length} songs ${Math.round(performance.now() - started)} ms`,
    );
    if (next.status === 'denied') clearPhoneCovers();
    else if (next.songs !== latest.current.songs) phoneCovers.scanned();
    if (next.status === 'denied' || mode) {
      const { folders } = parseChoice(Storage.getItemSync(key));
      save({
        mode: next.status === 'denied' ? 'off' : (mode ?? 'off'),
        folders,
      });
    }
    latest.current = next;
    setMusic(next);
    return next.status !== 'denied';
  }

  useEffect(() => {
    const request = pending.current;
    const resume = () => {
      if (parseChoice(Storage.getItemSync(key)).mode !== 'off') void refresh();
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

  async function choose(mode: PhoneChoice['mode']) {
    if (mode !== 'off') return refresh(mode);
    pending.current.attempt++;
    save({ ...choice, mode });
    clearPhoneCovers();
    latest.current = off;
    setMusic(off);
    return false;
  }
  const songs = useMemo(
    () => selectedSongs(music.songs, choice),
    [music.songs, choice],
  );
  function toggle(folder: string) {
    save({ ...choice, folders: toggleFolder(choice.folders, folder) });
  }
  return {
    ...choice,
    status: music.status,
    songs,
    scanned: music.songs,
    choose,
    toggle,
  };
}
