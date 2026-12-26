import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { folderOf } from '@/library/phone-folders';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';
export function Mp4Notice() {
  const { phone } = useLibrary();
  const { text, space, colors } = useAppTheme().theme;
  if (!phone.notice) return null;
  const { matches } = phone.notice;
  const folders = [...new Set(matches.map(folderOf))];
  return (
    <View style={{ gap: space[1], marginBottom: space[2] }}>
      <Text style={[text.body, { color: colors.text }]}>
        {phone.notice.text}
      </Text>
      <Text numberOfLines={1} style={[text.caption, { color: colors.textSub }]}>
        {folders.join('、')}
      </Text>
      <Text style={[text.caption, { color: colors.textSub }]}>
        フォルダ選択画面が開いたら、曲が入っているフォルダを選んでください。選んだフォルダの中だけ名前を変えます。
      </Text>
      <Button
        compact
        disabled={phone.busy}
        label='.m4a に変えて取り込む'
        onPress={phone.renameMp4}
      />
    </View>
  );
}
