import { MaterialSymbols_400Regular_Filled } from '@expo-google-fonts/material-symbols/400Regular_Filled';
import { SymbolView, type AndroidSymbol } from 'expo-symbols';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

// expo-symbols draws the outlined font, where "pause" is two hollow bars; this is its filled twin
const filledFont = {
  ios: 'regular',
  android: {
    name: 'MaterialSymbols_400Regular_Filled',
    font: MaterialSymbols_400Regular_Filled,
  },
} as const;

/** A Material Symbol. */
export function Icon({
  symbol,
  size,
  color,
  filled = false,
}: {
  symbol: AndroidSymbol;
  size: number;
  color: string;
  filled?: boolean;
}) {
  // it is drawn as text, which grows with the phone's font size setting and would be cut off
  const { fontScale } = useWindowDimensions();
  return (
    <SymbolView
      name={{ android: symbol }}
      size={size / fontScale}
      tintColor={color}
      weight={filled ? filledFont : undefined}
      style={{ width: size, height: size }}
    />
  );
}

/**
 * A round button with a Material Symbol. Its label is what a screen reader says. `on` makes it a toggle: on, it takes
 * the accent color and a dot, which is what shows in the mono theme. `outlined` rings it, as a secondary to a filled one.
 */
export function IconButton({
  symbol,
  label,
  onPress,
  size = 'touch',
  filled = false,
  outlined = false,
  on,
}: {
  symbol: AndroidSymbol;
  label: string;
  onPress: () => void;
  size?: 'touch' | 'touchLg' | 'playPhone';
  filled?: boolean;
  outlined?: boolean;
  on?: boolean;
}) {
  const { theme } = useAppTheme();
  const { colors, space, sizes } = theme;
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
        borderWidth: outlined ? 1 : 0,
        borderColor: colors.control,
        backgroundColor: filled ? colors.accent : 'transparent',
      }}
    >
      <Icon
        symbol={symbol}
        size={size === 'touch' ? space[6] : space[8]}
        color={color}
        filled={filled}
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
