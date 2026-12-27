import { phoneSongKey } from '@tonic/core/sync';
import { Alert } from 'react-native';

import { player } from '@/player/use-player';

import { beginEdit, finishEdit, pendingEdit, type Journal } from './songs';
import { currentTracks } from './tag-form';
import { nativeMusic } from './use-phone-music';

import type { PhoneSong } from './phone-music';
import type { Library } from './use-library';
import type { FileTagEdit } from '@tonic/core/tag-write';

const denied = '許可されなかったため、書き換えませんでした。';
const changed = 'ファイルが変わっていました。';
const unsupported = 'この形式は書き換えられません。';
const pending = '書き換えの確認が終わっていません。次回起動時に再確認します。';
function confirmRepair() {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      '書き換えの途中で止まった曲があります',
      '書き換えを再開しますか？',
      [
        { text: '後で', onPress: () => resolve(false) },
        { text: '再開', onPress: () => resolve(true) },
      ],
    ),
  );
}

async function complete(
  phone: Library['phone'],
  row: Journal,
  uri: string,
  mode: 'old' | 'partial' | 'new',
) {
  const files = nativeMusic();
  const json = JSON.stringify(row);
  const resume = player.suspend(uri);
  try {
    if (mode !== 'new') await files.commitEdit(json, uri, mode);
    const refreshed = await files.rescanEdit(json);
    const { songs, selected } = await phone.rescan();
    const after = songs.find((song) => song.uri === refreshed);
    if (!after) throw Error('missing');
    await finishEdit(row, after, selected);
    return '1 曲のタグを書き換えました。';
  } finally {
    resume?.();
  }
}

export async function editTags(
  { phone, sync }: Pick<Library, 'phone' | 'sync'>,
  request?: {
    tracks: PhoneSong[];
    edit: FileTagEdit;
    progress: (index: number, total: number) => void;
    onDone?: (() => void) | undefined;
    signal: AbortSignal;
  },
) {
  if (sync.busy.current)
    return request ? '同期や転送が終わってからお試しください。' : undefined;
  const files = nativeMusic();
  sync.busy.current = true;
  let touched = false;
  try {
    const row = await pendingEdit();
    if (row) {
      const current = await files.inspectEdit(JSON.stringify(row));
      if (!current) return request ? pending : undefined;
      touched = true;
      if (current.state === 'old' || current.state === 'changed') {
        await finishEdit(row);
        return current.state === 'changed'
          ? changed
          : request
            ? '元のファイルを確認しました。もう一度お試しください。'
            : undefined;
      }
      if (current.state === 'partial') {
        if (!(await confirmRepair())) return;
        if (!(await files.allowEdit([current.uri]))) return denied;
      }
      return await complete(phone, row, current.uri, current.state);
    }
    if (!request) return;
    const { edit, progress, signal } = request;
    const tracks = currentTracks(request.tracks, phone.scanned);
    if (!tracks.length) return '曲が見つかりませんでした。';
    if (tracks.length > 2000) return '一度に編集できるのは 2,000 曲までです。';
    if (!(await files.allowEdit(tracks.map((track) => track.uri))))
      return denied;
    touched = true;
    const reasons = new Set<string>();
    let written = 0;
    let unchanged = 0;
    for (const [index, track] of tracks.entries()) {
      if (signal.aborted) {
        unchanged += tracks.length - index;
        reasons.add('中止しました。');
        break;
      }
      progress(index + 1, tracks.length);
      const reason = await editOne(phone, track, edit);
      if (reason === pending) {
        reasons.add(pending);
        unchanged += tracks.length - index - 1;
        break;
      }
      if (reason) {
        unchanged++;
        reasons.add(reason);
      } else written++;
      if (index + 1 < tracks.length) await files.cleanupEdit();
    }
    if (written) request.onDone?.();
    return [
      written && written + ' 曲のタグを書き換えました。',
      unchanged && unchanged + ' 曲は元のままです。',
      ...reasons,
    ]
      .filter(Boolean)
      .join('');
  } finally {
    try {
      if (!(await pendingEdit())) await files.cleanupEdit();
    } finally {
      sync.busy.current = false;
      if (touched) sync.invalidate();
    }
  }
}

async function editOne(
  phone: Library['phone'],
  track: PhoneSong,
  edit: FileTagEdit,
) {
  const files = nativeMusic();
  try {
    const { volume, relativePath, fileName, format, size, uri, dateModified } =
      track;
    if (!fileName || relativePath === null || !size || !dateModified)
      return changed;
    if (
      format !== 'mp3' &&
      format !== 'flac' &&
      format !== 'm4a' &&
      format !== 'opus' &&
      format !== 'ogg'
    )
      return unsupported;

    const oldHash = await files.prepareEdit(JSON.stringify(track));
    const { writeCopy } = await import('./tag-stream');
    const newSize = await writeCopy(files, fileName, format, size, edit);
    const newHash = await files.verifyEdit();
    const journal = {
      uri,
      volume,
      relativePath,
      fileName,
      oldKey: phoneSongKey(track),
      oldSize: size,
      newSize,
      oldHash,
      newHash,
    };
    const delay = (dateModified + 3) * 1000 - Date.now();
    if (delay > 3000) return changed;
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    await beginEdit(journal);
    await complete(phone, journal, uri, 'old');
  } catch (error) {
    const row = await pendingEdit();
    if (row) {
      const status = await files
        .inspectEdit(JSON.stringify(row))
        .catch(() => null);
      if (status?.state === 'changed') {
        await finishEdit(row);
        return changed;
      }
      if (status?.state !== 'old') return pending;
      await finishEdit(row);
    }
    const reason = String(error);
    return /ENOSPC|No space/i.test(reason)
      ? '空き容量が足りません。'
      : reason.includes('FILE_CHANGED')
        ? changed
        : unsupported;
  }
}
