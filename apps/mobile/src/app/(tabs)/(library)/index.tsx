import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Text, View, type FlatList } from 'react-native';

import { Button } from '@/components/button';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import {
  groupHref,
  matching,
  viewLines,
  type BrowseView,
  type Find,
  type Line,
} from '@/library/browse';
import { LineList } from '@/library/line-list';
import { useLibrary } from '@/library/use-library';
import { ViewSwitch } from '@/library/view-switch';
import { SyncLine } from '@/sync/sync-line';
import { useAppTheme } from '@/theme/app-theme';

export default function LibraryScreen() {
  const { songs, sync } = useLibrary();
  const { view, start, dismiss } = sync;
  // a good result is gone when the user comes back
  useFocusEffect(useCallback(() => dismiss, [dismiss]));
  const syncButton = (
    <Button
      compact
      label='同期'
      disabled={view.status === 'looking' || view.status === 'running'}
      onPress={() => void start()}
    />
  );
  return (
    // must start at the top of the window: it compares its own height with where the keyboard begins
    <KeyboardAvoidingView behavior='padding' style={{ flex: 1 }}>
      <Screen title='ライブラリ' action={syncButton}>
        <SyncLine view={view} />
        {songs.status === 'failed' && (
          <Note text='曲の一覧を読み込めませんでした。アプリを開き直してください。' />
        )}
        {songs.status === 'ready' &&
          (songs.count === 0 ? (
            <Note text='スマホにはまだ曲がありません。PCの Tonic の「同期」で曲を選んでから、右上の「同期」を押してください。' />
          ) : (
            <Browse find={songs.find} onAction={dismiss} />
          ))}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Browse({ find, onAction }: { find: Find; onAction: () => void }) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const [view, setView] = useState<BrowseView>('artists');
  const [query, setQuery] = useState('');
  const list = useRef<FlatList<Line>>(null);
  // on its own: the compiler would build every line again on each keystroke
  const all = useMemo(() => viewLines(find, view), [find, view]);
  const lines = matching(all, find, view, query);
  return (
    <View style={{ flex: 1, gap: space[3] }}>
      <SearchField
        label='ライブラリを検索'
        placeholder='曲名・アーティスト・アルバム'
        value={query}
        onChange={(next) => {
          onAction();
          setQuery(next);
          list.current?.scrollToOffset({ offset: 0, animated: false });
        }}
      />
      <ViewSwitch
        view={view}
        count={lines.length}
        onChange={(next) => {
          onAction();
          setView(next);
        }}
      />
      {lines.length === 0 ? (
        <Note
          text={
            query.trim()
              ? '見つかりませんでした'
              : // only the playlists can be none: the other views have the phone's songs
                'スマホにはまだプレイリストがありません。PCの Tonic の「同期」でプレイリストを選んでから、右上の「同期」を押してください。'
          }
        />
      ) : (
        <View style={{ flex: 1, marginHorizontal: -layout.phonePaddingX }}>
          <LineList
            // each view starts at its top
            key={view}
            ref={list}
            lines={lines}
            onOpen={(key) => {
              if (view !== 'songs') router.navigate(groupHref(view, key));
            }}
          />
        </View>
      )}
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
