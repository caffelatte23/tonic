import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Text, View } from 'react-native';

import { IconButton } from '@/components/icon-button';
import { Screen } from '@/components/screen';
import {
  albumTile,
  groupHref,
  recentAlbums,
  viewLines,
  type Find,
  type GroupView,
  type SongGroup,
} from '@/library/browse';
import { CoverGrid, Tile } from '@/library/cover-grid';
import { LineRow } from '@/library/line-list';
import { onLastPlay, recentAlbumKeys } from '@/library/songs';
import { useLibrary } from '@/library/use-library';
import { player } from '@/player/use-player';
import { useAppTheme, useRowHeight } from '@/theme/app-theme';

const syncDate = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: false,
});

const openGroup = (key: string, view: GroupView) =>
  router.navigate(groupHref(view, key));
const openAlbum = (key: string) => openGroup(key, 'albums');

export default function HomeScreen() {
  const { songs, sync } = useLibrary();
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const [keys, setKeys] = useState<string[]>();
  useFocusEffect(
    useCallback(() => {
      if (songs.status === 'ready' && songs.count === 0) return;
      let focused = true;
      const refresh = () => {
        recentAlbumKeys(10).then(
          (recent) => {
            if (focused) setKeys(recent);
          },
          (error: unknown) =>
            console.warn('[library] recent albums not read', error),
        );
      };
      refresh();
      const unsubscribe = onLastPlay(refresh);
      return () => {
        focused = false;
        unsubscribe();
      };
    }, [songs]),
  );
  return (
    <Screen
      title='ホーム'
      action={
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space[1],
            flexShrink: 1,
          }}
        >
          <Text
            numberOfLines={1}
            style={[
              theme.text.caption,
              { color: colors.textSub, flexShrink: 1 },
            ]}
          >
            {sync.lastSyncAt === null
              ? '同期履歴なし'
              : `${syncDate.format(sync.lastSyncAt)}に同期`}
          </Text>
          <IconButton
            symbol='settings'
            label='設定を開く'
            onPress={() => router.push('/settings')}
          />
        </View>
      }
    >
      {songs.status === 'failed' && (
        <Note>
          曲の一覧を読み込めませんでした。アプリを開き直してください。
        </Note>
      )}
      {songs.status === 'ready' &&
        (songs.count === 0 ? (
          <Note>
            まだ曲がありません。PCの Tonic
            で曲を選んでから、「同期」タブで取り込んでください。
          </Note>
        ) : (
          <HomeLibrary find={songs.find} recentKeys={keys} />
        ))}
    </Screen>
  );
}

function HomeLibrary({
  find,
  recentKeys,
}: {
  find: Find;
  recentKeys: string[] | undefined;
}) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const height = useRowHeight();
  const albums = useMemo(() => viewLines(find, 'albums'), [find]);
  const playlists = useMemo(() => viewLines(find, 'playlists'), [find]);
  return (
    <View style={{ flex: 1, marginHorizontal: -layout.phonePaddingX }}>
      <CoverGrid
        lines={albums}
        onOpen={openAlbum}
        initialNumToRender={2}
        header={
          <View style={{ gap: space[6] }}>
            <View style={{ gap: space[3] }}>
              <SectionTitle>最近再生</SectionTitle>
              <RecentAlbums find={find} keys={recentKeys} />
            </View>
            <View style={{ gap: space[2] }}>
              <SectionTitle>プレイリスト</SectionTitle>
              {playlists.length === 0 ? (
                <Note>プレイリストは「同期」タブから取り込めます。</Note>
              ) : (
                <View style={{ marginHorizontal: -layout.phonePaddingX }}>
                  {playlists.map(
                    (line) =>
                      line.type === 'group' && (
                        <LineRow
                          key={line.key}
                          line={line}
                          height={height}
                          cover={line.cover}
                          onPress={() => openGroup(line.key, line.view)}
                        />
                      ),
                  )}
                </View>
              )}
            </View>
            <SectionTitle>アルバム</SectionTitle>
          </View>
        }
      />
    </View>
  );
}

function RecentAlbums({
  find,
  keys,
}: {
  find: Find;
  keys: string[] | undefined;
}) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const recent = useMemo(() => recentAlbums(find, keys ?? []), [find, keys]);
  if (!keys) return null;
  if (recent.length === 0)
    return (
      <Note>
        まだ再生したアルバムがありません。「同期」タブで曲を取り込んで再生すると、ここに表示されます。
      </Note>
    );
  return (
    <FlatList
      horizontal
      data={recent}
      keyExtractor={({ key }) => key}
      initialNumToRender={3}
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -layout.phonePaddingX }}
      contentContainerStyle={{
        paddingHorizontal: layout.phonePaddingX,
        gap: space[3],
      }}
      renderItem={renderRecentAlbum}
    />
  );
}

function renderRecentAlbum({ item }: { item: SongGroup }) {
  return <RecentAlbumTile album={item} />;
}

function RecentAlbumTile({ album }: { album: SongGroup }) {
  const { space, sizes } = useAppTheme().theme;
  const width = sizes.recentAlbumPhone;
  return (
    <View>
      <Tile line={albumTile(album, null)} width={width} onOpen={openAlbum} />
      <View
        style={{
          position: 'absolute',
          right: space[2],
          top: width - sizes.touch - space[2],
        }}
      >
        <IconButton
          symbol='play_arrow'
          label={`${album.label}を再生`}
          filled
          onPress={() => void player.play(album.tracks, 0, false)}
        />
      </View>
    </View>
  );
}

function SectionTitle({ children }: { children: string }) {
  const { theme } = useAppTheme();
  return (
    <Text
      accessibilityRole='header'
      style={[theme.text.section, { color: theme.colors.text }]}
    >
      {children}
    </Text>
  );
}

function Note({ children }: { children: string }) {
  const { theme } = useAppTheme();
  return (
    <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
      {children}
    </Text>
  );
}
