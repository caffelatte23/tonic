import { Pressable, Text, TextInput, View } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

/** A search box that reports each keystroke, with a button to clear it. */
export function SearchField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, sizes, space } = theme;
  const { fontFamily, fontSize } = theme.text.bodyLg;
  return (
    <View
      style={{
        flexDirection: 'row',
        minHeight: sizes.touch,
        borderWidth: 1,
        borderRadius: theme.radii.control,
        borderColor: colors.control,
        backgroundColor: colors.field,
      }}
    >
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
          paddingHorizontal: space[3],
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
