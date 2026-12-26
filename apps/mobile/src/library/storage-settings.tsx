import { bytes } from '@tonic/core/sync';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { SettingsPicker } from '@/components/settings-picker';
import { MoveNoRoom } from '@/library/move-downloads';
import {
  SdMissing,
  sdMissingMessage,
  type StorageLocation,
} from '@/library/storage-volume';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

export function StorageSettings() {
  const { theme } = useAppTheme();
  const { colors, space, sizes } = theme;
  const { storage } = useLibrary().sync;
  const row = {
    minHeight: sizes.touchLg,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  } as const;
  const section = [theme.text.section, { color: colors.text }];
  const body = [theme.text.body, { color: colors.text }];
  const caption = [theme.text.caption, { color: colors.textSub }];
  const chooseStorage = (location?: StorageLocation) => {
    void storage.change(location).then(
      (changed) => {
        if (!changed)
          Alert.alert('同期や削除の処理が終わってから変更してください');
      },
      (error: unknown) => {
        if (error instanceof MoveNoRoom) {
          Alert.alert(
            '保存先の空きが足りません',
            `${bytes(error.needBytes)} 必要ですが、空きは ${bytes(error.freeBytes)} です。`,
          );
        } else {
          Alert.alert(
            error instanceof SdMissing
              ? sdMissingMessage
              : '曲の移動を続けられませんでした',
          );
        }
      },
    );
  };
  const storageOptions = [
    {
      label: '本体',
      location: 'internal' as const,
      free: storage.internal,
    },
    {
      label: 'SDカード',
      location: storage.missing ? undefined : storage.sd?.location,
      free: storage.missing ? undefined : storage.sd?.freeBytes,
    },
  ];
  const selected = storage.selection?.location;
  const moving = storage.selection?.source;
  return (
    <View style={{ gap: space[1] }}>
      <Text accessibilityRole='header' style={section}>
        曲の保存場所
      </Text>
      <SettingsPicker
        label='保存先'
        options={storageOptions.map(({ label, location, free }) => ({
          label,
          checked:
            label === 'SDカード'
              ? selected?.startsWith('sd:') === true
              : selected === 'internal',
          disabled: !location || !selected || !!moving || storage.missing,
          detail: free === undefined ? '利用できません' : '空き ' + bytes(free),
          onPress: () => chooseStorage(location),
        }))}
      />
      {storage.missing ? (
        <Text accessibilityLiveRegion='polite' style={caption}>
          {sdMissingMessage}
        </Text>
      ) : storage.progress ? (
        <Text accessibilityLiveRegion='polite' style={caption}>
          曲を移動中（{storage.progress.done} / {storage.progress.total} 曲）
        </Text>
      ) : moving ? (
        <Pressable
          accessibilityRole='button'
          style={row}
          onPress={() => chooseStorage()}
        >
          <Text style={body}>曲の移動を再開する</Text>
        </Pressable>
      ) : (
        <Text style={caption}>
          同期した曲を置く場所です。変えると、すぐに曲を移します。
        </Text>
      )}
    </View>
  );
}
