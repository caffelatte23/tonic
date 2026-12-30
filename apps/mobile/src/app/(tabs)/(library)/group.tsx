import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { Cover } from '@/components/cover';
import { IconButton } from '@/components/icon-button';
import {
  artistAlbums,
  groupFacts,
  groupHref,
  groupLines,
  mostPlayed,
  openedGroup,
  playlistKey,
  pcOnlyCount,
  queueFrom,
  type Line,
} from '@/library/browse';
import { Tile } from '@/library/cover-grid';
import { canEdit } from '@/library/draft-entry';
import { DraftButton } from '@/library/draft-sheet';
import { LineList } from '@/library/line-list';
import { type Song } from '@/library/phone-music';
import { phoneHistory, allPlays, type StoredPlay } from '@/library/songs';
import { useLibrary } from '@/library/use-library';
import { player } from '@/player/use-player';
import { useAppTheme, useTileWidth } from '@/theme/app-theme';

/** Turns shuffle on and plays the songs from a random one. */
const playShuffled = (queue: Song[]) =>
  void player.play(queue, Math.floor(Math.random() * queue.length), true);

const openAlbum = (key: string) => router.push(groupHref('albums', key));

/**
 * One artist, album or playlist, named by `groupHref`. An album shows its cover, an artist its albums and most played
 * songs, and both play in order or shuffled.
 */
export default function GroupScreen() {
  const { theme } = useAppTheme();
  const { colors, space, layout, sizes } = theme;
  const tileWidth = useTileWidth();
  const { view, key } = useLocalSearchParams();
  const { songs } = useLibrary();
  // read again on each visit, as songs may have played since
  const [history, setHistory] =
    useState<Awaited<ReturnType<typeof phoneHistory>>>();
  const [plays, setPlays] = useState<StoredPlay[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (view === 'artists' && songs.status === 'ready') {
        void allPlays().then(setPlays);
        void phoneHistory(songs.playable).then(setHistory);
      }
    }, [view, songs]),
  );
  if (songs.status === 'loading') return null;

  const opened =
    songs.status === 'ready' ? openedGroup(songs.find, { view, key }) : null;
  if (!opened)
    return (
      <View style={{ gap: space[6], padding: layout.phonePaddingX }}>
        <Text style={[theme.text.body, { color: colors.textSub }]}>
          この一覧は、もうありません。ライブラリの内容が変わりました。
        </Text>
        <Button
          label='ライブラリに戻る'
          onPress={() => router.dismissTo('/library')}
        />
      </View>
    );

  const { group } = opened;
  const artist = opened.view === 'artists';
  const album = opened.view === 'albums' && group.key !== '';
  const all = groupLines(opened.view, group);
  const { queue } = queueFrom(all, '');
  const played = artist ? mostPlayed(group, plays, 5, history) : [];
  const lines: Line[] = artist
    ? played.length > 0
      ? [{ type: 'heading', key: 'played', title: 'よく聴く曲' }, ...played]
      : []
    : all;
  const section = [theme.text.section, { color: colors.text }];
  const titles = (
    <View style={{ flex: 1, gap: space[1] }}>
      <Text
        accessibilityRole='header'
        style={[theme.text.titleDetail, { color: colors.text }]}
      >
        {group.label}
      </Text>
      <EditPlaylist id={group.key} view={opened.view} />
      {groupFacts(opened.view, group).map((fact) => (
        <Text key={fact} style={[theme.text.body, { color: colors.textSub }]}>
          {fact}
        </Text>
      ))}
    </View>
  );
  const controls = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}>
      {titles}
      <IconButton
        symbol='shuffle'
        label='シャッフル再生'
        outlined
        onPress={() => playShuffled(queue)}
      />
      <IconButton
        symbol='play_arrow'
        label='再生'
        size='touchLg'
        filled
        onPress={() => void player.play(queue, 0, false)}
      />
    </View>
  );
  const padded = {
    gap: space[6],
    paddingHorizontal: layout.phonePaddingX,
    paddingBottom: space[3],
  };
  const header = album ? (
    <View style={padded}>
      <Cover
        track={group.tracks.find(({ cover }) => cover) ?? group.tracks[0]!}
        glow
        style={{ width: sizes.albumCoverPhone, alignSelf: 'center' }}
      />
      {controls}
    </View>
  ) : artist ? (
    <View style={padded}>
      {controls}
      <View style={{ gap: space[3] }}>
        <Text accessibilityRole='header' style={section}>
          アルバム
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            columnGap: space[4],
            rowGap: space[6],
          }}
        >
          {artistAlbums(group).map((line) => (
            <Tile
              key={line.key}
              line={line}
              width={tileWidth}
              onOpen={openAlbum}
            />
          ))}
        </View>
      </View>
    </View>
  ) : (
    <View
      style={{
        paddingHorizontal: layout.phonePaddingX,
        paddingBottom: space[3],
      }}
    >
      {titles}
    </View>
  );
  const pcOnly = album ? pcOnlyCount(group) : 0;
  const footer =
    pcOnly > 0 ? (
      <Text
        style={[
          theme.text.caption,
          {
            color: colors.textSub,
            paddingHorizontal: layout.phonePaddingX,
            paddingVertical: space[4],
          },
        ]}
      >
        ほかの{pcOnly}曲はPCにだけあります
      </Text>
    ) : undefined;
  return (
    <LineList
      lines={lines}
      header={header}
      footer={footer}
      ruled={album || artist}
      covers={artist}
    />
  );
}

function EditPlaylist({ id, view }: { id: string; view: string }) {
  const { drafts, playlists } = useLibrary();
  if (view !== 'playlists') return null;
  const playlist = playlists.find((item) => playlistKey(item) === id);
  if (playlist && canEdit(playlist)) return <DraftButton playlist={playlist} />;
  const draft = drafts.find((item) => item.id === id);
  if (!draft || draft.sentTo) return null;
  return <DraftButton draft={draft} onDeleted={() => router.back()} />;
}
