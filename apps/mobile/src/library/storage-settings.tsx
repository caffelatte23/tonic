import { bytes } from '@tonic/core/sync';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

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
      label: '内部ストレージ',
      location: 'internal' as const,
      free: storage.internal,
    },
    {
      label: 'SD カード',
      location: storage.missing ? undefined : storage.sd?.location,
      free: storage.missing ? undefined : storage.sd?.freeBytes,
    },
  ];
  const selected = storage.selection?.location;
  const moving = storage.selection?.source;
  return (
    <View style={{ gap: space[1] }}>
      <Text accessibilityRole='header' style={section}>
        保存場所
      </Text>
      <View accessibilityRole='radiogroup' accessibilityLabel='保存場所'>
        {storageOptions.map(({ label, location, free }) => {
          const checked =
            label === 'SD カード'
              ? selected?.startsWith('sd:') === true
              : selected === 'internal';
          const disabled =
            !location || !selected || !!moving || storage.missing || checked;
          return (
            <Pressable
              key={label}
              accessibilityRole='radio'
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => chooseStorage(location)}
              android_ripple={{ color: colors.selected }}
              style={[
                row,
                {
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: space[3],
                },
              ]}
            >
              <Text style={[body, checked && { color: colors.accent }]}>
                {label}
                {checked ? '（使用中）' : ''}
              </Text>
              <Text style={caption}>
                {free === undefined ? '利用できません' : `空き ${bytes(free)}`}
              </Text>
            </Pressable>
          );
        })}
      </View>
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
      ) : null}
    </View>
  );
}
