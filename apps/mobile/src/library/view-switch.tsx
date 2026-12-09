import { views } from '@tonic/core/browse';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

import type { BrowseView } from '@/library/browse';

const order: BrowseView[] = ['albums', 'artists', 'songs', 'playlists'];
const labelOf = (view: BrowseView) =>
  view === 'playlists' ? 'プレイリスト' : views[view].label;

/** アルバム / アーティスト / 曲 / プレイリスト as underlined tabs over a divider. */
export function ViewSwitch({
  view,
  onChange,
}: {
  view: BrowseView;
  onChange: (view: BrowseView) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  return (
    // large font settings scroll the tabs sideways instead of wrapping them onto a second row
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole='tablist'
      style={{
        flexGrow: 0,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
      }}
      contentContainerStyle={{ columnGap: space[5] }}
    >
      {order.map((each) => {
        const selected = each === view;
        return (
          <Pressable
            key={each}
            accessibilityRole='tab'
            accessibilityState={{ selected }}
            onPress={() => onChange(each)}
            style={{
              minHeight: theme.sizes.touch,
              justifyContent: 'center',
              borderBottomWidth: theme.sizes.tabUnderline,
              borderColor: selected ? colors.text : 'transparent',
            }}
          >
            <Text
              style={[
                theme.text.section,
                selected
                  ? { color: colors.text }
                  : {
                      fontFamily: theme.text.body.fontFamily,
                      color: colors.textSub,
                    },
              ]}
            >
              {labelOf(each)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
