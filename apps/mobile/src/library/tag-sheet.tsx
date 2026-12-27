import { tagEdit, maxTagTextLength, type Cover } from '@tonic/core/tag-write';
import { File } from 'expo-file-system';
import { useMemo, useState } from 'react';
import { Alert, Image, Platform, Text, TextInput, View } from 'react-native';
import { safeParse } from 'valibot';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { useAppTheme } from '@/theme/app-theme';

import { editTags } from './tag-edit';
import { currentTracks, tagChanges, tagFields, readCover } from './tag-form';
import { useLibrary } from './use-library';

import type { PhoneSong } from './phone-music';

export function TagButton({
  onPress,
  compact = false,
}: {
  onPress: () => void;
  compact?: boolean;
}) {
  const { sync } = useLibrary();
  if (Platform.OS !== 'android' || Number(Platform.Version) < 30) return null;
  return (
    <Button
      label='タグを編集'
      compact={compact}
      kind='secondary'
      disabled={
        !!sync.moving ||
        !!sync.outgoing?.sending ||
        ['running', 'looking', 'finishing', 'moving-storage'].includes(
          sync.view.status,
        )
      }
      onPress={onPress}
    />
  );
}
export function TagSheet({
  tracks: chosen,
  onClose,
  onDone,
}: {
  tracks: PhoneSong[];
  onDone?: () => void;
  onClose: () => void;
}) {
  const library = useLibrary();
  const { theme } = useAppTheme();
  const [tracks] = useState(() => currentTracks(chosen, library.phone.scanned));
  const form = useMemo(() => tagFields(tracks), [tracks]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [cover, setCover] = useState<{ uri: string; image: Cover }>();
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState<AbortController>();
  const [progress, setProgress] = useState('');
  const [stopping, setStopping] = useState(false);
  async function pick() {
    setReading(true);
    try {
      const file = await File.pickFileAsync({
        mimeTypes: ['image/jpeg', 'image/png'],
      });
      if (!file.canceled)
        setCover({ uri: file.result.uri, image: await readCover(file.result) });
    } catch (error) {
      Alert.alert(
        error instanceof Error ? error.message : '画像を読み込めませんでした。',
      );
    } finally {
      setReading(false);
    }
  }
  async function save() {
    const changes = tagChanges(form, values);
    if (typeof changes === 'string') return Alert.alert(changes);
    const parsed = safeParse(
      tagEdit,
      cover ? { ...changes, cover: cover.image } : changes,
    );
    if (!parsed.success) return Alert.alert('変更する項目を入力してください。');
    const controller = new AbortController();
    setSaving(controller);
    try {
      const result = await editTags(library, {
        tracks,
        edit: parsed.output,
        signal: controller.signal,
        progress: (index, total) =>
          setProgress('タグを書き換え中：' + index + ' / ' + total + ' 曲'),
        onDone,
      });
      onClose();
      if (result) Alert.alert(result);
    } catch {
      Alert.alert('書き換えを確認できませんでした。');
    } finally {
      setSaving(undefined);
      setProgress('');
      setStopping(false);
    }
  }
  if (!tracks.length)
    return (
      <Sheet title='曲が見つかりませんでした。' onClose={onClose}>
        <Button label='閉じる' onPress={onClose} />
      </Sheet>
    );
  if (saving)
    return (
      <Sheet title={progress || '書き換えの許可を確認中'} onClose={() => {}}>
        <Button
          label='中止'
          disabled={!progress || stopping}
          onPress={() => {
            saving.abort();
            setStopping(true);
          }}
        />
      </Sheet>
    );
  return (
    <Sheet
      title='タグを編集'
      text='曲のファイルを書き換えます。PC にある同じ曲のタグは変わりません。'
      onClose={onClose}
      footer={
        <Button label='保存' disabled={reading} onPress={() => void save()} />
      }
    >
      {form.map(({ key, label, max, initial }) => (
        <View key={key}>
          <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
            {label}
          </Text>
          <TextInput
            accessibilityLabel={label}
            placeholder={
              initial === undefined && values[key] === undefined
                ? '複数の値'
                : ''
            }
            placeholderTextColor={theme.colors.textSub}
            style={[theme.text.body, { color: theme.colors.text }]}
            underlineColorAndroid={theme.colors.textSub}
            keyboardType={max ? 'number-pad' : 'default'}
            maxLength={maxTagTextLength}
            value={values[key] ?? initial ?? ''}
            onChangeText={(value) =>
              setValues((previous) => ({ ...previous, [key]: value }))
            }
          />
        </View>
      ))}

      {cover && (
        <Image
          accessibilityLabel='選択したジャケット'
          source={{ uri: cover.uri }}
          style={{ width: theme.sizes.thumb, aspectRatio: 1 }}
          resizeMode='contain'
        />
      )}
      <Button
        label='ジャケットを選ぶ'
        disabled={reading}
        kind='secondary'
        onPress={() => void pick()}
      />
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
