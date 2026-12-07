import { views } from '@tonic/core/browse';
import { Pressable, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

import type { BrowseView } from '@/library/browse';

const order = Object.keys(views) as BrowseView[];
const unit: Record<BrowseView, string> = {
  artists: '組',
  albums: '枚',
  songs: '曲',
};

/** アーティスト / アルバム / 曲, and how many entries the current one lists. */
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
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: space[2],
      }}
    >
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
                {views[each].label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text
        accessibilityLiveRegion='polite'
        style={[
          theme.text.label,
          { flexGrow: 1, textAlign: 'right', color: colors.textSub },
        ]}
      >
        {count} {unit[view]}
      </Text>
    </View>
  );
}
