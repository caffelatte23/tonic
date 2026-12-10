import { Pressable, Text } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

/**
 * The phone's text button. Primary and danger are filled, secondary is outlined.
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
  kind?: 'primary' | 'secondary' | 'danger';
  compact?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useAppTheme();
  const { colors, sizes, space } = theme;
  const fill = kind === 'danger' ? colors.danger : colors.accent;
  const outlined = kind === 'secondary';
  const text = {
    primary: colors.onAccent,
    secondary: colors.text,
    danger: colors.onDanger,
  }[kind];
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
        borderColor: outlined ? colors.control : fill,
        backgroundColor: outlined ? 'transparent' : fill,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text
        style={[
          compact ? theme.text.label : theme.text.section,
          { color: text },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
