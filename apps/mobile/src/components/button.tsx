import { Pressable, Text } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

/**
 * The phone's text button, as the `button` recipe's touch size: primary is filled, secondary outlined.
 * A compact one fits beside a title.
 */
export function Button({
  label,
  onPress,
  kind = 'primary',
  compact = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary';
  compact?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useAppTheme();
  const { colors, sizes, space } = theme;
  const primary = kind === 'primary';
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: colors.selected }}
      style={{
        minHeight: compact ? sizes.touch : sizes.touchLg,
        paddingHorizontal: compact ? space[4] : space[6],
        borderRadius: theme.radii.pill,
        borderWidth: 1,
        borderColor: primary ? colors.accent : colors.control,
        backgroundColor: primary ? colors.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text
        style={[
          compact ? theme.text.label : theme.text.section,
          { color: primary ? colors.onAccent : colors.text },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
