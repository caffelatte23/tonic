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
import {
  mp4Notice,
  mp4RenameResult,
  mp4Scope,
  type Mp4,
  off,
  readPhoneMusic,
  type Scan,
} from '@/library/phone-music';

const key = 'phone-music';
const permission =
  Number(Platform.Version) >= 33
    ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
    : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;

const settingsHint = 'Android の設定で「写真と動画」を許可すると探せます。';
const searchKey = 'phone-mp4';
const video = PermissionsAndroid.PERMISSIONS.READ_MEDIA_VIDEO;
export function nativeMusic() {
  return requireNativeModule<{
    allowEdit(uris: string[]): Promise<boolean>;
    prepareEdit(song: string): Promise<string>;
    verifyEdit(): Promise<string>;
    cleanupEdit(): Promise<void>;
    inspectEdit(row: string): Promise<{
      uri: string;
      state: 'old' | 'new' | 'partial' | 'changed';
    } | null>;
    commitEdit(
      row: string,
      uri: string,
      expected: 'old' | 'partial',
    ): Promise<void>;
    rescanEdit(row: string): Promise<string>;
    readCopy(offset: number, size: number): Uint8Array;
    writeCopy(offset: number, data: Uint8Array): void;
    truncateCopy(size: number): void;
    sha256(uri: string): Promise<import('@tonic/core/sync').ContentHash>;
    trash(records: string): Promise<string[]>;
    read(previous: string | null): Promise<Scan | null>;
    findMp4(folders: string[] | null): Promise<Mp4[]>;
    renameMp4(uris: string[]): Promise<number>;
  }>('PhoneMusic');
}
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

  const [files, setFiles] = useState<Mp4[]>([]);
  const [busy, setBusy] = useState(false);
  const [mp4Result, setMp4Result] = useState('');
  const search = useRef(0);
  const notice = useMemo(() => mp4Notice(files, choice), [files, choice]);
  async function scan(scope: PhoneChoice, request = false) {
    const id = ++search.current;
    const folders = mp4Scope(scope);
    if (folders?.length === 0 || !Storage.getItemSync(searchKey)) {
      setFiles([]);
      return;
    }
    try {
      if (Number(Platform.Version) >= 33) {
        if (request)
          await PermissionsAndroid.requestMultiple(
            Number(Platform.Version) >= 34
              ? [
                  video,
                  PermissionsAndroid.PERMISSIONS
                    .READ_MEDIA_VISUAL_USER_SELECTED,
                ]
              : [video],
          );
        if (!(await PermissionsAndroid.check(video))) {
          if (id === search.current) setFiles([]);
          if (request) setMp4Result(settingsHint);
          return;
        }
      }
      if (id !== search.current) return;
      setMp4Result((previous) => (previous === settingsHint ? '' : previous));
      const found = await nativeMusic().findMp4(folders);
      if (id !== search.current) return;
      setFiles(found);
      if (request && !found.length)
        setMp4Result('拡張子が .mp4 の曲は見つかりませんでした。');
    } catch {
      if (id === search.current) setFiles([]);
      if (request) setMp4Result('曲を探せませんでした。');
    }
  }
  async function findMp4() {
    if (asking.current) return;
    asking.current = true;
    setBusy(true);
    setMp4Result('');
    try {
      Storage.setItemSync(searchKey, '1');
      await scan(choice, true);
    } finally {
      asking.current = false;
      setBusy(false);
    }
  }
  async function renameMp4() {
    if (!notice || asking.current) return;
    asking.current = true;
    setBusy(true);
    setMp4Result('');
    try {
      let renamed = 0;
      const volumes = new Set(notice.matches.map((file) => file.volume));
      for (const volume of volumes) {
        const batch = notice.matches.filter((file) => file.volume === volume);
        // oxlint-disable-next-line react-doctor/async-await-in-loop -- Android has one pending folder picker.
        renamed += await nativeMusic().renameMp4(batch.map((file) => file.uri));
      }
      setMp4Result(mp4RenameResult(notice.matches.length, renamed));
    } catch {
      setMp4Result('名前の変更を完了できませんでした。');
    } finally {
      asking.current = false;
      setBusy(false);
      if (parseChoice(Storage.getItemSync(key)).mode !== 'off')
        await refresh(undefined, true);
    }
  }
  async function refresh(mode?: 'all' | 'folders', force = false) {
    if (asking.current) return;
    asking.current = !!mode;
    const attempt = ++pending.current.attempt;
    const started = performance.now();
    const next = await readPhoneMusic(
      force ? { ...latest.current, stamp: null } : latest.current,
      async () =>
        mode
          ? (await PermissionsAndroid.request(permission)) ===
            PermissionsAndroid.RESULTS.GRANTED
          : PermissionsAndroid.check(permission),
      (stamp) => nativeMusic().read(stamp),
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
    void scan(parseChoice(Storage.getItemSync(key)));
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
    if (asking.current) return false;
    setMp4Result('');
    if (mode !== 'off') return refresh(mode);
    pending.current.attempt++;
    save({ ...choice, mode });
    clearPhoneCovers();
    latest.current = off;
    setMusic(off);
    void scan({ ...choice, mode });
    return false;
  }
  const songs = useMemo(
    () => selectedSongs(music.songs, choice),
    [music.songs, choice],
  );
  function toggle(folder: string) {
    if (asking.current) return;
    setMp4Result('');
    const next = { ...choice, folders: toggleFolder(choice.folders, folder) };
    save(next);
    void scan(next);
  }
  return {
    ...choice,
    status: music.status,
    notice,
    mp4Result,
    showVideoSettings: mp4Result === settingsHint,
    busy,
    findMp4,
    renameMp4,
    songs,
    scanned: music.songs,
    async rescan() {
      if (
        !(await refresh(undefined, true)) ||
        latest.current.status !== 'ready'
      )
        throw Error('scan');
      return {
        songs: latest.current.songs,
        selected: selectedSongs(
          latest.current.songs,
          parseChoice(Storage.getItemSync(key)),
        ),
      };
    },
    choose,
    toggle,
  };
}
