import { router } from 'expo-router';
import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  View,
  type FlatList,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon-button';
import { SearchField } from '@/components/search-field';
import {
  groupHref,
  searchLines,
  type Find,
  type GroupView,
  type Line,
} from '@/library/browse';
import { LineList } from '@/library/line-list';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

const openGroup = (key: string, view: GroupView) => {
  Keyboard.dismiss();
  router.push(groupHref(view, key));
};

const closeSearch = () => {
  Keyboard.dismiss();
  if (router.canGoBack()) router.back();
  else router.replace('/');
};

export default function SearchScreen() {
  const { theme } = useAppTheme();
  const { colors, layout, space } = theme;
  const { songs } = useLibrary();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query.trim());

  return (
    <KeyboardAvoidingView behavior='padding' style={{ flex: 1 }}>
      <SafeAreaView
        edges={['top']}
        style={{ flex: 1, backgroundColor: colors.bg }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space[3],
            paddingHorizontal: layout.phonePaddingX,
            paddingTop: layout.phonePaddingTop,
          }}
        >
          <View style={{ flex: 1 }}>
            <SearchField
              label='ライブラリを検索'
              placeholder='ライブラリを検索'
              value={query}
              onChange={setQuery}
            />
          </View>
          <Pressable
            accessibilityRole='button'
            onPress={closeSearch}
            style={{
              minHeight: theme.sizes.touch,
              justifyContent: 'center',
              flexShrink: 1,
            }}
          >
            <Text style={[theme.text.body, { color: colors.textSub }]}>
              キャンセル
            </Text>
          </Pressable>
        </View>
        {songs.status === 'ready' && (
          <Results find={songs.find} query={deferredQuery} />
        )}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const Results = memo(function Results({
  find,
  query,
}: {
  find: Find;
  query: string;
}) {
  const { theme } = useAppTheme();
  const { colors, layout, space } = theme;
  const list = useRef<FlatList<Line>>(null);
  const lines = useMemo(() => searchLines(find, query), [find, query]);
  useEffect(() => {
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query]);

  if (lines.length)
    return (
      <LineList
        ref={list}
        lines={lines}
        covers
        searchResults
        onOpen={openGroup}
      />
    );
  if (!query) return null;
  return (
    <ScrollView keyboardDismissMode='on-drag'>
      <View
        style={{
          alignItems: 'center',
          gap: space[3],
          paddingTop: layout.searchEmptyTop,
          paddingBottom: space[6],
          paddingHorizontal: layout.phonePaddingX,
        }}
      >
        <Icon symbol='search_off' size={space[8]} color={colors.textSub} />
        <Text
          accessibilityRole='header'
          accessibilityLiveRegion='polite'
          style={[
            theme.text.section,
            { color: colors.text, textAlign: 'center' },
          ]}
        >
          「{query}」に一致する結果はありません
        </Text>
        <Text
          style={[
            theme.text.body,
            { color: colors.textSub, textAlign: 'center' },
          ]}
        >
          PCにだけある曲は、ここには出てきません。PCの Tonic
          で同期の対象に加えてください。
        </Text>
      </View>
    </ScrollView>
  );
});
