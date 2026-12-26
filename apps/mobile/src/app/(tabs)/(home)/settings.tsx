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
import { Sheet } from '@/components/sheet';
import { Mp4Notice } from '@/library/mp4-notice';
import { allDeletedSongs } from '@/library/songs';
import { StorageSettings } from '@/library/storage-settings';
import { useLibrary } from '@/library/use-library';
import { loadPairing } from '@/sync/pc';
import { useAppTheme } from '@/theme/app-theme';

import type { ThemePreference } from '@tonic/tokens';

const themeOptions: [ThemePreference, string][] = [
  ['system', 'スマホの設定に合わせる'],
  ['dark', 'ダーク'],
  ['mono', '白黒'],
];

export default function SettingsScreen() {
  const { theme, pref, choose } = useAppTheme();
  const { colors, space, sizes, radii, layout } = theme;
  const {
    phone,
    sync: { unpair, clearDownloads, restoreSongs },
  } = useLibrary();
  const navigation = useNavigation();
  const openFolders = () => router.push('/phone-folders');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pcName, setPcName] = useState<string | null>();
  const [deletedCount, setDeletedCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let focused = true;
      setPcName(undefined);
      void loadPairing().then(
        (pairing) => {
          if (focused) setPcName(pairing?.pcName ?? null);
        },
        () => {
          if (focused) Alert.alert('PCの接続情報を読み込めませんでした');
        },
      );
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

  const confirmUnpair = () => {
    Alert.alert(
      'PCとの接続を解除しますか？',
      '解除しても、スマホに入っている曲はそのまま聴けます。',
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '解除する',
          style: 'destructive',
          onPress: () => {
            void unpair().then(
              (removed) => {
                if (removed) setPcName(null);
                else Alert.alert('同期の処理が終わってから解除してください');
              },
              () => Alert.alert('PCとの接続を解除できませんでした'),
            );
          },
        },
      ],
    );
  };

  const row = {
    minHeight: sizes.touchLg,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  } as const;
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
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: layout.phonePaddingX, gap: space[7] }}
    >
      <View style={{ gap: space[1] }}>
        <Text accessibilityRole='header' style={section}>
          テーマ
        </Text>
        <View accessibilityRole='radiogroup' accessibilityLabel='テーマ'>
          {themeOptions.map(([value, label]) => {
            const checked = pref === value;
            return (
              <Pressable
                key={value}
                accessibilityRole='radio'
                accessibilityState={{ checked }}
                onPress={() => choose(value)}
                android_ripple={{ color: colors.selected }}
                style={[
                  row,
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'flex-start',
                    gap: space[3],
                  },
                ]}
              >
                <View
                  style={{
                    padding: space[1],
                    borderWidth: 1,
                    borderRadius: radii.pill,
                    borderColor: checked ? colors.accent : colors.control,
                  }}
                >
                  <View
                    style={{
                      padding: space[1],
                      borderRadius: radii.pill,
                      backgroundColor: colors.accent,
                      // toggling backgroundColor from transparent drops the rounding on Android
                      opacity: checked ? 1 : 0,
                    }}
                  />
                </View>
                <Text style={[body, { flexShrink: 1 }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={{ gap: space[1] }}>
        <Text accessibilityRole='header' style={section}>
          スマホの中の音楽
        </Text>
        <View
          accessibilityRole='radiogroup'
          accessibilityLabel='スマホの中の音楽'
        >
          {(
            [
              ['off', '使わない'],
              ['all', '端末の音楽すべて'],
              ['folders', '選んだフォルダだけ'],
            ] as const
          ).map(([value, label]) => {
            const checked = phone.mode === value;
            return (
              <Pressable
                key={value}
                accessibilityRole='radio'
                accessibilityState={{ checked }}
                disabled={checked}
                onPress={async () => {
                  if (
                    (await phone.choose(value)) &&
                    value === 'folders' &&
                    navigation.isFocused()
                  )
                    openFolders();
                }}
                android_ripple={{ color: colors.selected }}
                style={row}
              >
                <Text style={[body, checked && { color: colors.accent }]}>
                  {label}
                  {checked ? '（使用中）' : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {phone.mode === 'folders' && (
          <Pressable
            accessibilityRole='button'
            style={row}
            onPress={openFolders}
          >
            <Text style={[body, { color: colors.accent }]}>フォルダを選ぶ</Text>
          </Pressable>
        )}
        <Text style={caption}>{phoneSummary(phone)}</Text>
        <Mp4Settings />
      </View>
      <StorageSettings />
      {pcName !== undefined && (
        <View style={{ gap: space[1] }}>
          <Text accessibilityRole='header' style={section}>
            つないでいるPC
          </Text>
          <View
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
            <Text style={[body, { flexShrink: 1 }]}>{pcName ?? '未接続'}</Text>
            {pcName !== null && (
              <Pressable
                accessibilityRole='button'
                onPress={() => router.push('/pair')}
                android_ripple={{ color: colors.selected }}
                style={{ minHeight: sizes.touch, justifyContent: 'center' }}
              >
                <Text style={[caption, { textDecorationLine: 'underline' }]}>
                  つなぎ直す
                </Text>
              </Pressable>
            )}
          </View>
          {pcName !== null && (
            <>
              <Pressable
                accessibilityRole='button'
                onPress={confirmUnpair}
                android_ripple={{ color: colors.selected }}
                style={row}
              >
                <Text style={body}>解除する</Text>
              </Pressable>
              <Text style={caption}>
                解除しても、スマホに入っている曲はそのまま聴けます。
              </Text>
            </>
          )}
        </View>
      )}
      <View style={{ gap: space[1] }}>
        <Text accessibilityRole='header' style={section}>
          PCから同期した曲
        </Text>
        <Pressable
          accessibilityRole='button'
          onPress={() => setConfirmDelete(true)}
          android_ripple={{ color: colors.selected }}
          style={row}
        >
          <Text style={[body, { color: colors.danger }]}>すべて削除する</Text>
        </Pressable>
        <Text style={caption}>
          削除する前に確認します。次の同期で、また受け取れます。
        </Text>
        {deletedCount > 0 && (
          <>
            <Pressable
              accessibilityRole='button'
              onPress={restoreDeleted}
              android_ripple={{ color: colors.selected }}
              style={row}
            >
              <Text style={body}>削除した曲を戻す（{deletedCount}曲）</Text>
            </Pressable>
            <Text style={caption}>次の同期で、また受け取ります。</Text>
          </>
        )}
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

function phoneSummary(phone: ReturnType<typeof useLibrary>['phone']) {
  if (phone.status === 'denied')
    return '音楽の読み取りが許可されていません。スマホの設定で「アプリ」→「Tonic」→「権限」から許可してください。';
  if (phone.status === 'failed')
    return '音楽を読み込めませんでした。アプリを開き直すと再試行します。';
  if (phone.status !== 'ready')
    return 'スマホにある音楽もライブラリに表示できます。';
  if (phone.mode === 'folders' && !phone.folders.length)
    return 'フォルダが選ばれていないため、スマホの曲は表示されません。';
  const source =
    phone.mode === 'folders'
      ? `選択中の${phone.folders.length}フォルダに`
      : '端末に';
  return `${source}${phone.songs.length}曲見つかりました。同期した曲と重なるものはまとめて表示します。`;
}

function Mp4Settings() {
  const { phone } = useLibrary();
  const { text, colors, sizes } = useAppTheme().theme;
  const body = [text.body, { color: colors.accent }];
  const caption = [text.caption, { color: colors.textSub }];
  const row = { minHeight: sizes.touch, justifyContent: 'center' as const };
  if (phone.mode === 'off' || Number(Platform.Version) < 30) return null;
  return (
    <>
      <Pressable
        accessibilityRole='button'
        style={row}
        disabled={
          phone.busy || (phone.mode === 'folders' && !phone.folders.length)
        }
        onPress={phone.findMp4}
      >
        <Text style={body}>見つからない形式の曲を探す</Text>
      </Pressable>
      <Text style={caption}>
        {phone.mode === 'folders' && !phone.folders.length
          ? '先にフォルダを選んでください。'
          : '動画の一覧から音だけの .mp4 を探します。許可しない場合や一部だけを許可した場合は、これまでどおり音楽だけを表示します。'}
      </Text>
      {phone.mp4Result ? (
        <Text accessibilityLiveRegion='polite' style={caption}>
          {phone.mp4Result}
        </Text>
      ) : null}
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
