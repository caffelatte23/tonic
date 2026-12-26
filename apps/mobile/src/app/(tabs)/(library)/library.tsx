import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/icon-button';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import {
  groupHref,
  viewLines,
  type BrowseView,
  type Find,
} from '@/library/browse';
import { CoverGrid } from '@/library/cover-grid';
import { DraftButton } from '@/library/draft-sheet';
import { LineList } from '@/library/line-list';
import { Mp4Notice } from '@/library/mp4-notice';
import { useLibrary } from '@/library/use-library';
import { ViewSwitch } from '@/library/view-switch';
import { useAppTheme } from '@/theme/app-theme';

export default function LibraryScreen() {
  const { songs } = useLibrary();
  return (
    <Screen title='ライブラリ'>
      <Mp4Notice />
      {songs.status === 'failed' && (
        <Note text='曲の一覧を読み込めませんでした。アプリを開き直してください。' />
      )}
      {songs.status === 'ready' &&
        (songs.count === 0 && !songs.find('playlists', '').length ? (
          <>
            <DraftButton />
            <Empty />
          </>
        ) : (
          <Browse find={songs.find} empty={!songs.count} />
        ))}
    </Screen>
  );
}

function Browse({ find, empty }: { find: Find; empty: boolean }) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const [view, setView] = useState<BrowseView>(empty ? 'playlists' : 'albums');
  const lines = useMemo(() => viewLines(find, view), [find, view]);
  return (
    <View style={{ flex: 1, gap: space[3] }}>
      <SearchField
        label='ライブラリを検索'
        placeholder='ライブラリを検索'
        onPress={() => router.push('/search')}
      />
      <ViewSwitch view={view} onChange={setView} />
      {view === 'playlists' && <DraftButton />}
      {lines.length === 0 ? (
        view === 'playlists' ? (
          <Note text='曲を長押しして「プレイリストに追加」を選べます。' />
        ) : (
          <Empty />
        )
      ) : (
        <View style={{ flex: 1, marginHorizontal: -layout.phonePaddingX }}>
          {view === 'albums' ? (
            <CoverGrid
              lines={lines}
              onOpen={(key) => router.navigate(groupHref(view, key))}
            />
          ) : (
            <LineList
              // each view starts at its top
              key={view}
              lines={lines}
              onOpen={(key, groupView) =>
                router.navigate(groupHref(groupView, key))
              }
            />
          )}
        </View>
      )}
    </View>
  );
}

function Empty() {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  return (
    <View
      style={{ alignItems: 'center', gap: space[3], paddingTop: space[10] }}
    >
      <View
        style={{
          width: theme.sizes.emptyIcon,
          aspectRatio: 1,
          borderRadius: theme.radii.pill,
          borderWidth: 1,
          borderColor: colors.control,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon
          symbol='music_note'
          size={theme.icon.header}
          color={colors.textSub}
        />
      </View>
      <Text
        accessibilityRole='header'
        style={[theme.text.sheetTitle, { color: colors.text }]}
      >
        まだ曲がありません
      </Text>
      <Text
        style={[
          theme.text.body,
          { color: colors.textSub, textAlign: 'center' },
        ]}
      >
        ホームの設定で「端末の音楽すべて」を選ぶか、「同期」タブからPCの曲を取り込んでください。
      </Text>
    </View>
  );
}

function Note({ text }: { text: string }) {
  const { theme } = useAppTheme();
  return (
    <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
      {text}
    </Text>
  );
}
