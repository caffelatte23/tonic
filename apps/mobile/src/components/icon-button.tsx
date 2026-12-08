import { SymbolView, type AndroidSymbol } from 'expo-symbols';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

/**
 * A round button with a Material Symbol. Its label is what a screen reader says. `on` makes it a toggle: on, it takes
 * the accent color and a dot, which is what shows in the mono theme.
 */
export function IconButton({
  symbol,
  label,
  onPress,
  size = 'touch',
  filled = false,
  on,
}: {
  symbol: AndroidSymbol;
  label: string;
  onPress: () => void;
  size?: 'touch' | 'touchLg';
  filled?: boolean;
  on?: boolean;
}) {
  const { theme } = useAppTheme();
  const { colors, space, sizes } = theme;
  // the symbol is drawn as text, which grows with the phone's font size setting and would be cut off
  const { fontScale } = useWindowDimensions();
  const icon = size === 'touch' ? space[6] : space[8];
  const plain = on ? colors.accent : colors.text;
  const color = filled ? colors.onAccent : plain;
  return (
    <Pressable
      accessibilityRole={on === undefined ? 'button' : 'togglebutton'}
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      onPress={onPress}
      android_ripple={{ color: colors.selected }}
      style={{
        width: sizes[size],
        height: sizes[size],
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        borderRadius: theme.radii.pill,
        backgroundColor: filled ? colors.accent : 'transparent',
      }}
    >
      <SymbolView
        name={{ android: symbol }}
        size={icon / fontScale}
        tintColor={color}
        style={{ width: icon, height: icon }}
      />
      {on && (
        <View
          style={{
            position: 'absolute',
            bottom: space[1],
            width: space[1],
            height: space[1],
            borderRadius: theme.radii.pill,
            backgroundColor: color,
          }}
        />
      )}
    </Pressable>
  );
}
