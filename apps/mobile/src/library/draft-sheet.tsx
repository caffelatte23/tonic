import {
  phoneSongKey,
  maxPlaylistName,
  type PhonePlaylist,
} from '@tonic/core/sync';
import { randomUUID } from 'expo-crypto';
import { useMemo, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { songKey } from '@/library/song-id';
import { createDraft, editDraft, type Draft } from '@/library/songs';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

import type { PhoneSong } from '@/library/phone-music';
import type { Selection } from '@/library/selection';
import type { SongId } from '@/library/song-id';
type Entry = PhonePlaylist['songs'][number];
const entryKey = (song: Entry) =>
  'id' in song ? songKey(song) : phoneSongKey(song);
const unique = (songs: Entry[]) => [
  ...new Map(songs.map((song) => [entryKey(song), song])).values(),
];
function entry(song: SongId | PhoneSong): Entry {
  if ('pcId' in song) return { id: song.id, pcId: song.pcId };
  const {
    title,
    artist,
    album,
    albumArtist,
    trackNo,
    discNo,
    durationMs,
    missingTitle,
  } = song;
  return {
    title,
    artist,
    album,
    albumArtist,
    trackNo,
    discNo,
    durationMs,
    missingTitle,
  };
}

type Options = { draft?: Draft; onDeleted?: () => void; onDone?: () => void };
export function DraftButton({
  selection,
  ...options
}: Options & { selection?: Selection }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        compact
        kind='secondary'
        label={
          selection
            ? 'プレイリストに追加'
            : options.draft
              ? 'プレイリストを編集'
              : '新規プレイリスト'
        }
        onPress={() => setOpen(true)}
      />
      {open && (
        <DraftSheet
          {...options}
          selected={selection ? [...selection.values()] : []}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function DraftSheet({
  draft,
  selected,
  onDone,
  onDeleted,
  onClose,
}: Options & { selected: (SongId | PhoneSong)[]; onClose: () => void }) {
  const { theme } = useAppTheme();
  const { drafts, read, songs: library, sync } = useLibrary();
  const titles = useMemo(
    () =>
      new Map(
        draft && library.status === 'ready'
          ? library.playable.map((track) => [songKey(track), track.title])
          : [],
      ),
    [draft, library],
  );
  const [name, setName] = useState(draft?.name ?? '');
  const [songs, setSongs] = useState(
    () => draft?.songs ?? unique(selected.map(entry)),
  );
  const [saving, setSaving] = useState(false);
  const blocked =
    saving || ['looking', 'running', 'finishing'].includes(sync.view.status);
  const text = [theme.text.body, { color: theme.colors.text }];
  async function save(action: () => Promise<void>, deleted = false) {
    if (blocked) return;
    setSaving(true);
    try {
      await action();
      read();
      onClose();
      onDone?.();
      if (deleted) onDeleted?.();
    } catch {
      setSaving(false);
      Alert.alert('プレイリストを保存できませんでした。');
    }
  }
  const update = { name: name.trim(), songs };
  function move(index: number, to: number) {
    const next = songs.slice();
    next.splice(to, 0, ...next.splice(index, 1));
    setSongs(next);
  }
  return (
    <Sheet
      title={
        draft
          ? 'プレイリストを編集'
          : selected.length
            ? 'プレイリストに追加'
            : '新規プレイリスト'
      }
      text='次の同期で PC へ送ります。送ったあとは PC で編集できます。'
      onClose={onClose}
    >
      {selected.length > 0 &&
        drafts
          .filter((item) => !item.sentTo)
          .map((item) => (
            <Button
              key={item.id}
              label={item.name}
              kind='secondary'
              disabled={blocked}
              onPress={() =>
                void save(() =>
                  editDraft(item, { songs: unique([...item.songs, ...songs]) }),
                )
              }
            />
          ))}
      <TextInput
        accessibilityLabel='プレイリスト名'
        placeholder='プレイリスト名'
        placeholderTextColor={theme.colors.textSub}
        style={[
          ...text,
          {
            padding: theme.space[3],
            borderColor: theme.colors.line,
            borderWidth: 1,
          },
        ]}
        value={name}
        maxLength={maxPlaylistName}
        onChangeText={setName}
      />
      <Button
        label={draft ? '保存' : '作成'}
        disabled={blocked || !update.name}
        onPress={() =>
          void save(() =>
            draft
              ? editDraft(draft, update)
              : createDraft({ id: randomUUID(), ...update }),
          )
        }
      />
      {draft &&
        songs.map((song, i) => {
          const title = 'id' in song ? titles.get(songKey(song)) : song.title;
          return (
            <View key={entryKey(song)} style={{ gap: theme.space[1] }}>
              <Text style={text}>
                {i + 1}. {title ?? 'スマホにない曲'}
              </Text>
              <View style={{ flexDirection: 'row', gap: theme.space[2] }}>
                <Button
                  compact
                  kind='secondary'
                  label='上へ'
                  disabled={!i}
                  onPress={() => move(i, i - 1)}
                />
                <Button
                  compact
                  kind='secondary'
                  label='下へ'
                  disabled={i === songs.length - 1}
                  onPress={() => move(i, i + 1)}
                />
                <Button
                  compact
                  kind='secondary'
                  label='外す'
                  onPress={() => setSongs(songs.filter((_, at) => at !== i))}
                />
              </View>
            </View>
          );
        })}
      {draft && (
        <Button
          label='プレイリストを削除'
          kind='danger'
          disabled={blocked}
          onPress={() =>
            Alert.alert(
              '「' + draft.name + '」を削除しますか？',
              '曲はスマホに残ります。',
              [
                { text: 'キャンセル' },
                {
                  text: '削除',
                  onPress: () => void save(() => editDraft(draft, null), true),
                },
              ],
            )
          }
        />
      )}
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
