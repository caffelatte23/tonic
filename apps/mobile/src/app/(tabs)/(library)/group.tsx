import { router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { Cover } from '@/components/cover';
import { IconButton } from '@/components/icon-button';
import {
  groupFacts,
  groupLines,
  openedGroup,
  pcOnlyCount,
  queueFrom,
} from '@/library/browse';
import { LineList } from '@/library/line-list';
import { useLibrary } from '@/library/use-library';
import { player } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

import type { StoredSong } from '@/library/songs';

/** Turns shuffle on and plays the songs from a random one. */
const playShuffled = (queue: StoredSong[]) =>
  void player.play(queue, Math.floor(Math.random() * queue.length), true);

/** One artist, album or playlist, named by `groupHref`. An album shows its cover and plays in order or shuffled. */
export default function GroupScreen() {
  const { theme } = useAppTheme();
  const { colors, space, layout, sizes } = theme;
  const { view, key } = useLocalSearchParams();
  const { songs } = useLibrary();
  if (songs.status === 'loading') return null;

  const opened =
    songs.status === 'ready' ? openedGroup(songs.find, { view, key }) : null;
  if (!opened)
    return (
      <View style={{ gap: space[6], padding: layout.phonePaddingX }}>
        <Text style={[theme.text.body, { color: colors.textSub }]}>
          この一覧は、もうありません。同期で変わったか、なくなったのかもしれません。
        </Text>
        <Button
          label='ライブラリに戻る'
          onPress={() => router.dismissTo('/')}
        />
      </View>
    );

  const { group } = opened;
  const lines = groupLines(opened.view, group);
  const album = opened.view === 'albums' && group.key !== '';
  const { queue } = queueFrom(lines, '');
  const titles = (
    <View style={{ flex: 1, gap: space[1] }}>
      <Text
        accessibilityRole='header'
        style={[theme.text.titleDetail, { color: colors.text }]}
      >
        {group.label}
      </Text>
      {groupFacts(opened.view, group).map((fact) => (
        <Text key={fact} style={[theme.text.body, { color: colors.textSub }]}>
          {fact}
        </Text>
      ))}
    </View>
  );
  const header = album ? (
    <View
      style={{
        gap: space[6],
        paddingHorizontal: layout.phonePaddingX,
        paddingBottom: space[3],
      }}
    >
      <Cover
        track={group.tracks.find(({ cover }) => cover) ?? group.tracks[0]!}
        glow
        style={{ width: sizes.albumCoverPhone, alignSelf: 'center' }}
      />
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}
      >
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
    <LineList lines={lines} header={header} footer={footer} ruled={album} />
  );
}
