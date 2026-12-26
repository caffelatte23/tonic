import {
  tagEdit,
  maxTagTextLength,
  maxTrackNo,
  maxDiscNo,
  maxYear,
} from '@tonic/core/tag-write';
import { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { safeParse } from 'valibot';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { useAppTheme } from '@/theme/app-theme';

import { editTags } from './tag-edit';
import { useLibrary } from './use-library';

import type { PhoneSong } from './phone-music';

const fields = [
  ['title', 'タイトル'],
  ['artist', 'アーティスト'],
  ['album', 'アルバム'],
  ['albumArtist', 'アルバムアーティスト'],
  ['trackNo', '曲番号', maxTrackNo],
  ['discNo', 'ディスク番号', maxDiscNo],
  ['year', '年', maxYear],
  ['genre', 'ジャンル'],
] as const;
export function TagSheet({
  track,
  onClose,
}: {
  track: PhoneSong;
  onClose: () => void;
}) {
  const library = useLibrary();
  const { theme } = useAppTheme();
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  async function save() {
    const changes: Record<string, string | number | null> = {};
    for (const [key, label, max] of fields) {
      const value = values[key];
      if (value === undefined || value === String(track[key] ?? '')) continue;
      if (
        max &&
        value &&
        (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max)
      )
        return Alert.alert(label + 'は 1〜' + max + ' にしてください');
      changes[key] = max ? (value ? Number(value) : null) : value;
    }
    const parsed = safeParse(tagEdit, changes);
    if (!parsed.success) return Alert.alert('変更する項目を入力してください。');
    setSaving(true);
    try {
      const result = await editTags(library, { track, edit: parsed.output });
      onClose();
      if (result) Alert.alert(result);
    } catch {
      Alert.alert('書き換えを確認できませんでした。');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Sheet
      title='タグを編集'
      text='曲のファイルを書き換えます。PC にある同じ曲のタグは変わりません。'
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      {fields.map(([key, label, max]) => (
        <View key={key}>
          <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
            {label}
          </Text>
          <TextInput
            accessibilityLabel={label}
            editable={!saving}
            style={[theme.text.body, { color: theme.colors.text }]}
            underlineColorAndroid={theme.colors.textSub}
            keyboardType={max ? 'number-pad' : 'default'}
            maxLength={maxTagTextLength}
            value={values[key] ?? String(track[key] ?? '')}
            onChangeText={(value) =>
              setValues((previous) => ({ ...previous, [key]: value }))
            }
          />
        </View>
      ))}
      <Button
        label={saving ? 'タグを書き換え中' : '保存'}
        disabled={saving}
        onPress={() => void save()}
      />
      <Button
        label='キャンセル'
        disabled={saving}
        kind='secondary'
        onPress={onClose}
      />
    </Sheet>
  );
}
