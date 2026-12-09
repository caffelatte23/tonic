import { views } from '@tonic/core/browse';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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
    <View
      accessibilityRole='tablist'
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        columnGap: space[5],
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
      }}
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
    </View>
  );
}
