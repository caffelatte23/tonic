import { Pressable, Text, TextInput, View } from 'react-native';

import { Icon } from '@/components/icon-button';
import { useAppTheme } from '@/theme/app-theme';

/** Opens search on the library screen, or edits the query on the search screen. */
export function SearchField({
  label,
  placeholder,
  ...action
}: {
  label: string;
  placeholder: string;
} & (
  | { onPress: () => void }
  | { value: string; onChange: (value: string) => void }
)) {
  const { theme } = useAppTheme();
  const { colors, sizes, space } = theme;
  const { fontFamily, fontSize } = theme.text.bodyLg;
  const opensSearch = 'onPress' in action;
  const frame = {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touch,
    paddingLeft: space[3],
    gap: space[2],
    borderWidth: 1,
    borderRadius: opensSearch ? theme.radii.control : theme.radii.pill,
    borderColor: colors.control,
    backgroundColor: opensSearch ? colors.field : colors.bg,
  } as const;
  if (opensSearch)
    return (
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={label}
        onPress={action.onPress}
        style={frame}
      >
        <Text
          numberOfLines={1}
          style={[
            theme.text.bodyLg,
            { flex: 1, paddingRight: space[3], color: colors.textSub },
          ]}
        >
          {placeholder}
        </Text>
      </Pressable>
    );

  const { value, onChange } = action;
  return (
    <View style={frame}>
      <Icon symbol='search' size={theme.icon.inline} color={colors.textSub} />
      <TextInput
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={colors.textSub}
        value={value}
        onChangeText={onChange}
        autoCapitalize='none'
        autoCorrect={false}
        returnKeyType='search'
        cursorColor={colors.accent}
        style={{
          flex: 1,
          minHeight: sizes.touch,
          paddingRight: space[3],
          paddingVertical: 0,
          color: colors.text,
          fontFamily,
          fontSize,
        }}
      />
      {value !== '' && (
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='検索を消す'
          onPress={() => onChange('')}
          android_ripple={{ color: colors.selected, borderless: true }}
          style={{
            minWidth: sizes.touch,
            minHeight: sizes.touch,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={[theme.text.sheetTitle, { color: colors.textSub }]}>
            ×
          </Text>
        </Pressable>
      )}
    </View>
  );
}
