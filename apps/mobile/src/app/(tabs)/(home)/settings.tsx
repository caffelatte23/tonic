import Constants from 'expo-constants';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Button } from '@/components/button';
import { Icon } from '@/components/icon-button';
import { SettingsPicker } from '@/components/settings-picker';
import { Sheet } from '@/components/sheet';
import { Mp4Notice } from '@/library/mp4-notice';
import { phoneSummary } from '@/library/phone-summary';
import { allDeletedSongs } from '@/library/songs';
import { StorageSettings } from '@/library/storage-settings';
import { useLibrary } from '@/library/use-library';
import { syncDate } from '@/sync/sync-date';
import { useSettingsPc } from '@/sync/use-settings-pc';
import { useAppTheme } from '@/theme/app-theme';

import type { PhoneChoice } from '@/library/phone-folders';
import type { ThemePreference } from '@tonic/tokens';

const themeOptions: [ThemePreference, string][] = [
  ['system', '自動'],
  ['dark', 'ダーク'],
  ['mono', '白黒'],
];

const phoneOptions: [PhoneChoice['mode'], string][] = [
  ['off', '使わない'],
  ['all', 'すべての曲'],
  ['folders', '選んだフォルダだけ'],
];

export default function SettingsScreen() {
  const { theme, pref, choose } = useAppTheme();
  const { colors, space, sizes, layout } = theme;
  const {
    phone,
    sync: { lastSyncAt, clearDownloads, restoreSongs },
  } = useLibrary();
  const navigation = useNavigation();
  const openFolders = () => router.push('/phone-folders');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const pc = useSettingsPc();
  const [deletedCount, setDeletedCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let focused = true;
      void allDeletedSongs().then(
        (songs) => {
          if (focused) setDeletedCount(songs.length);
        },
        (error: unknown) =>
          console.warn('[library] deleted songs not read', error),
      );
      return () => {
        focused = false;
      };
    }, []),
  );

  const section = [theme.text.section, { color: colors.text }];
  const body = [theme.text.body, { color: colors.text }];
  const caption = [theme.text.caption, { color: colors.textSub }];
  const dismissDelete = () => setConfirmDelete(false);
  const deleteAll = () => {
    dismissDelete();
    void clearDownloads().then(
      (deleted) => {
        if (!deleted) Alert.alert('同期の処理が終わってから削除してください');
      },
      () => Alert.alert('スマホの曲を削除できませんでした'),
    );
  };
  const restoreDeleted = () => {
    void restoreSongs().then(
      (restored) => {
        if (restored) setDeletedCount(0);
        else Alert.alert('同期の処理が終わってから戻してください');
      },
      () => Alert.alert('削除した曲を戻せませんでした'),
    );
  };
  const confirmRestore = () =>
    Alert.alert(
      `削除した ${deletedCount} 曲を戻しますか？`,
      '次の同期で、また受け取ります。',
      [
        { text: 'キャンセル', style: 'cancel' },
        { text: '戻す', onPress: restoreDeleted },
      ],
    );
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: layout.phonePaddingX, gap: space[7] }}
    >
      <View style={{ gap: space[1] }}>
        <Text accessibilityRole='header' style={section}>
          表示
        </Text>
        <SettingsPicker
          label='テーマ'
          options={themeOptions.map(([value, label]) => ({
            label,
            checked: pref === value,
            onPress: () => choose(value),
          }))}
        />
      </View>
      {pc !== undefined && (
        <View style={{ gap: space[1] }}>
          <Text accessibilityRole='header' style={section}>
            つないでいるPC
          </Text>
          <SettingsRow
            label={pc ?? '未接続'}
            note={
              pc
                ? lastSyncAt === null
                  ? '未同期'
                  : `${syncDate.format(lastSyncAt)} に同期`
                : 'PC とつなぐ'
            }
            onPress={() => router.push(pc ? '/pc' : '/pair')}
          />
        </View>
      )}
      <View style={{ gap: space[1] }}>
        <Text accessibilityRole='header' style={section}>
          スマホにもともとある曲
        </Text>
        <SettingsPicker
          label='ライブラリに出す曲'
          options={phoneOptions.map(([value, label]) => ({
            label,
            checked: phone.mode === value,
            detail:
              value === 'all' && phone.status === 'ready'
                ? phone.scanned.length.toLocaleString('ja-JP') + ' 曲'
                : undefined,
            onPress: async () => {
              if (
                (await phone.choose(value)) &&
                value === 'folders' &&
                navigation.isFocused()
              )
                openFolders();
            },
          }))}
        />
        {phone.mode === 'folders' && (
          <SettingsRow
            label='フォルダを選ぶ'
            count={phone.folders.length + ' フォルダ'}
            onPress={openFolders}
          />
        )}
        <Mp4Settings />
        <Text style={caption}>{phoneSummary(phone.mode, phone.status)}</Text>
      </View>
      <StorageSettings />
      <View style={{ gap: space[1] }}>
        <Text accessibilityRole='header' style={section}>
          スマホに入れた曲
        </Text>
        <SettingsRow
          label='削除した曲を戻す'
          count={deletedCount + ' 曲'}
          disabled={!deletedCount}
          onPress={confirmRestore}
        />
        <Pressable
          accessibilityRole='button'
          style={{ minHeight: sizes.touchLg, justifyContent: 'center' }}
          android_ripple={{ color: colors.selected }}
          onPress={() => setConfirmDelete(true)}
        >
          <Text style={[body, { color: colors.danger }]}>すべて削除する</Text>
        </Pressable>
        <Text style={caption}>
          削除する前に確認します。PCの曲とスマホにもともとある曲は消えません。
        </Text>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={caption}>Tonic</Text>
        <Text style={[theme.text.data, { color: colors.textSub }]}>
          {Constants.expoConfig?.version}
        </Text>
      </View>
      <Sheet
        title='PCから同期した曲をすべて削除しますか？'
        text='PCの曲やスマホにもともとある曲は消えません。次の同期で、また受け取れます。'
        visible={confirmDelete}
        onClose={dismissDelete}
      >
        <Button label='すべて削除する' kind='danger' onPress={deleteAll} />
        <Button label='キャンセル' kind='secondary' onPress={dismissDelete} />
      </Sheet>
    </ScrollView>
  );
}

function SettingsRow({
  label,
  note,
  count,
  disabled = false,
  onPress,
}: {
  label: string;
  note?: string;
  count?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors, text, sizes, space } = useAppTheme().theme;
  const caption = [text.caption, { color: colors.textSub }];
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: colors.selected }}
      style={{
        flexDirection: 'row',
        minHeight: sizes.touchLg,
        paddingVertical: space[2],
        alignItems: 'center',
        gap: space[2],
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text
          style={[
            text.body,
            { color: disabled ? colors.textSub : colors.text },
          ]}
        >
          {label}
        </Text>
        {!!note && (
          <Text accessibilityLiveRegion='polite' style={caption}>
            {note}
          </Text>
        )}
      </View>
      {count !== undefined && <Text style={caption}>{count}</Text>}
      <Icon symbol='chevron_right' color={colors.control} size={space[6]} />
    </Pressable>
  );
}

function Mp4Settings() {
  const { phone } = useLibrary();
  const { text, colors, sizes } = useAppTheme().theme;
  const body = [text.body, { color: colors.text }];
  const row = { minHeight: sizes.touch, justifyContent: 'center' as const };
  if (phone.mode === 'off' || Number(Platform.Version) < 30) return null;
  const needsFolder = phone.mode === 'folders' && !phone.folders.length;
  return (
    <>
      <SettingsRow
        label='音だけの .mp4 を .m4a にする'
        disabled={phone.busy || needsFolder}
        onPress={phone.findMp4}
        note={
          needsFolder
            ? '先にフォルダを選んでください。'
            : phone.busy
              ? '検索中…'
              : phone.mp4Result
        }
      />
      {phone.showVideoSettings ? (
        <Pressable
          accessibilityRole='button'
          style={row}
          onPress={() => void Linking.openSettings()}
        >
          <Text style={body}>Android の設定で許可する</Text>
        </Pressable>
      ) : null}
      <Mp4Notice />
    </>
  );
}
