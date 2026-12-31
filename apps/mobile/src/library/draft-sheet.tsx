import { maxPlaylistName } from '@tonic/core/sync';
import { randomUUID } from 'expo-crypto';
import { useMemo, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { playlistKey } from '@/library/browse';
import {
  canEdit,
  entry,
  entryKey,
  playlistEntries,
  playlistSongs,
  unique,
} from '@/library/draft-entry';
import {
  createDraft,
  editDraft,
  editPlaylist,
  type Draft,
  type StoredPlaylist,
} from '@/library/songs';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

import type { PhoneSong } from '@/library/phone-music';
import type { PlaylistSong } from '@/library/schema';
import type { Selection } from '@/library/selection';
import type { SongId } from '@/library/song-id';
type Options = {
  draft?: Draft;
  playlist?: StoredPlaylist;
  onDeleted?: () => void;
  onDone?: () => void;
};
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
            : options.draft || options.playlist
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
  playlist: shown,
  selected,
  onDone,
  onDeleted,
  onClose,
}: Options & { selected: (SongId | PhoneSong)[]; onClose: () => void }) {
  const { theme } = useAppTheme();
  const { drafts, read, songs: library, sync } = useLibrary();
  // as it was opened, so a sync under the open sheet makes the save fail instead of removing what it brought
  const [playlist] = useState(shown);
  const editing = draft ?? playlist;
  const titles = useMemo(
    () =>
      new Map(
        editing && library.status === 'ready'
          ? library.playable.map((track) => [
              entryKey(entry(track)),
              track.title,
            ])
          : [],
      ),
    [editing, library],
  );
  const [name, setName] = useState(draft?.name ?? '');
  const [songs, setSongs] = useState(
    () =>
      draft?.songs ??
      (playlist && playlistEntries(playlist)) ??
      unique(selected.map(entry)),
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
        editing
          ? 'プレイリストを編集'
          : selected.length
            ? 'プレイリストに追加'
            : '新規プレイリスト'
      }
      text={
        playlist
          ? '変更は次の同期で PC のプレイリストに反映します。'
          : '次の同期で PC へ送ります。'
      }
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
      <PcPlaylists
        selected={selected}
        disabled={blocked}
        onAdd={(item, added) =>
          void save(() =>
            editPlaylist(randomUUID(), item, [...item.trackIds, ...added]),
          )
        }
      />
      {!playlist && (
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
      )}
      <Button
        label={editing ? '保存' : '作成'}
        disabled={blocked || (!playlist && !update.name)}
        onPress={() =>
          void save(() =>
            playlist
              ? editPlaylist(
                  randomUUID(),
                  playlist,
                  playlistSongs(playlist, songs),
                )
              : draft
                ? editDraft(draft, update)
                : createDraft({ id: randomUUID(), ...update }),
          )
        }
      />
      {editing &&
        songs.map((song, i) => {
          const title =
            titles.get(entryKey(song)) ??
            ('id' in song ? 'スマホにない曲' : song.title);
          return (
            <View key={entryKey(song)} style={{ gap: theme.space[1] }}>
              <Text style={text}>
                {i + 1}. {title}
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

/** The PC's playlists to add the selected songs to, each with how many of them it can take. */
function PcPlaylists({
  selected,
  disabled,
  onAdd,
}: {
  selected: (SongId | PhoneSong)[];
  disabled: boolean;
  onAdd: (playlist: StoredPlaylist, songs: PlaylistSong[]) => void;
}) {
  const { theme } = useAppTheme();
  const { playlists } = useLibrary();
  if (!selected.length) return null;
  const choices = playlists
    .filter(canEdit)
    .map((playlist) => ({ playlist, ids: playlistSongs(playlist, selected) }));
  return (
    <>
      {choices.map(({ playlist, ids }) => (
        <Button
          key={playlistKey(playlist)}
          label={
            ids.length === selected.length
              ? playlist.name
              : `${playlist.name}（${selected.length} 曲のうち ${ids.length} 曲）`
          }
          kind='secondary'
          disabled={disabled || !ids.length}
          onPress={() => onAdd(playlist, ids)}
        />
      ))}
      {choices.length > 0 && selected.some((song) => !('pcId' in song)) && (
        <Text style={[theme.text.caption, { color: theme.colors.textSub }]}>
          スマホにもともとある曲は、PC に同じ曲があれば次の同期で入ります。PC
          にない曲は外れます。入れたいときは、先に「PC
          へ送る」で送ってください。
        </Text>
      )}
      {choices.some(({ ids }) => ids.length < selected.length) && (
        <Text style={[theme.text.caption, { color: theme.colors.textSub }]}>
          別の PC から同期した曲は、この PC のプレイリストに入れられません。
        </Text>
      )}
    </>
  );
}
