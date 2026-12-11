import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { useAppTheme } from '@/theme/app-theme';

/** Below a list whose songs are being selected: how many are, and what to do with them. */
export function SelectionBar({
  count,
  onCancel,
  onDelete,
}: {
  count: number;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space, layout } = theme;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space[3],
        paddingHorizontal: layout.phonePaddingX,
        paddingVertical: space[2],
        borderTopWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
    >
      <Text
        accessibilityLiveRegion='polite'
        style={[theme.text.body, { flex: 1, color: colors.text }]}
      >
        {count}曲を選択中
      </Text>
      <Button label='キャンセル' kind='secondary' compact onPress={onCancel} />
      <Button
        label='削除'
        kind='danger'
        compact
        disabled={count === 0}
        onPress={onDelete}
      />
    </View>
  );
}
