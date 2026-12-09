import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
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
import { LineList } from '@/library/line-list';
import { useLibrary } from '@/library/use-library';
import { ViewSwitch } from '@/library/view-switch';
import { useAppTheme } from '@/theme/app-theme';

export default function LibraryScreen() {
  const { songs } = useLibrary();
  const syncButton = (
    <Button compact label='同期' onPress={() => router.navigate('/sync')} />
  );
  return (
    <Screen title='ライブラリ' action={syncButton}>
      {songs.status === 'failed' && (
        <Note text='曲の一覧を読み込めませんでした。アプリを開き直してください。' />
      )}
      {songs.status === 'ready' &&
        (songs.count === 0 ? <Empty /> : <Browse find={songs.find} />)}
    </Screen>
  );
}

function Browse({ find }: { find: Find }) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const [view, setView] = useState<BrowseView>('albums');
  const lines = useMemo(() => viewLines(find, view), [find, view]);
  return (
    <View style={{ flex: 1, gap: space[3] }}>
      <SearchField
        label='ライブラリを検索'
        placeholder='ライブラリを検索'
        onPress={() => router.push('/search')}
      />
      <ViewSwitch view={view} onChange={setView} />
      {lines.length === 0 ? (
        <Note text='スマホにはまだプレイリストがありません。PCの Tonic の「同期」でプレイリストを選んでから、右上の「同期」を押してください。' />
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
        PCの Tonic の「同期」で曲を選んでから、右上の「同期」を押してください。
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
