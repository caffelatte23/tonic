import { Pressable, Text } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

/** The phone's text button, as the `button` recipe's touch size: primary is filled, secondary outlined. */
export function Button({
  label,
  onPress,
  kind = 'primary',
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary';
}) {
  const { theme } = useAppTheme();
  const { colors } = theme;
  const primary = kind === 'primary';
  return (
    <Pressable
      accessibilityRole='button'
      onPress={onPress}
      android_ripple={{ color: colors.selected }}
      style={{
        minHeight: theme.sizes.touchLg,
        paddingHorizontal: theme.space[6],
        borderRadius: theme.radii.pill,
        borderWidth: 1,
        borderColor: primary ? colors.accent : colors.control,
        backgroundColor: primary ? colors.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <Text
        style={[
          theme.text.section,
          { color: primary ? colors.onAccent : colors.text },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
