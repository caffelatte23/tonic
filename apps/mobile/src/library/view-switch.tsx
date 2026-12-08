import { views } from '@tonic/core/browse';
import { Pressable, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

import type { BrowseView } from '@/library/browse';

const unit: Record<BrowseView, string> = {
  artists: '組',
  albums: '枚',
  songs: '曲',
  playlists: '個',
};
const order = Object.keys(unit) as BrowseView[];
const labelOf = (view: BrowseView) =>
  view === 'playlists' ? 'プレイリスト' : views[view].label;

/**
 * アーティスト / アルバム / 曲 / プレイリスト, and under them how many entries the current one lists. Beside them, the count
 * would fit in some views only, and the list would jump between views.
 */
export function ViewSwitch({
  view,
  count,
  onChange,
}: {
  view: BrowseView;
  count: number;
  onChange: (view: BrowseView) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  return (
    <View style={{ gap: space[2] }}>
      <View
        accessibilityRole='tablist'
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}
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
                minWidth: theme.sizes.touch,
                paddingHorizontal: space[3],
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 1,
                borderRadius: theme.radii.pill,
                borderColor: selected ? colors.accent : colors.control,
                backgroundColor: selected ? colors.accent : colors.bg,
              }}
            >
              <Text
                style={[
                  theme.text.label,
                  { color: selected ? colors.onAccent : colors.text },
                ]}
              >
                {labelOf(each)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text
        accessibilityLiveRegion='polite'
        style={[theme.text.label, { color: colors.textSub }]}
      >
        {count} {unit[view]}
      </Text>
    </View>
  );
}
