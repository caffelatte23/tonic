import { Text } from 'react-native';

import { Screen } from '@/components/screen';
import { useAppTheme } from '@/theme/app-theme';

export default function LibraryScreen() {
  const { theme } = useAppTheme();
  return (
    <Screen title='ライブラリ'>
      <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
        まだ曲がありません
      </Text>
    </Screen>
  );
}
