import { SymbolView, type AndroidSymbol } from 'expo-symbols';
import { Pressable, useWindowDimensions } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

/** A round button with a Material Symbol. Its label is what a screen reader says. */
export function IconButton({
  symbol,
  label,
  onPress,
  size = 'touch',
  filled = false,
}: {
  symbol: AndroidSymbol;
  label: string;
  onPress: () => void;
  size?: 'touch' | 'touchLg';
  filled?: boolean;
}) {
  const { theme } = useAppTheme();
  const { colors, space, sizes } = theme;
  // the symbol is drawn as text, which grows with the phone's font size setting and would be cut off
  const { fontScale } = useWindowDimensions();
  const icon = size === 'touch' ? space[6] : space[8];
  return (
    <Pressable
      accessibilityRole='button'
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
        tintColor={filled ? colors.onAccent : colors.text}
        style={{ width: icon, height: icon }}
      />
    </Pressable>
  );
}
