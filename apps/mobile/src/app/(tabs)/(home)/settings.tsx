import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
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
  const { unpair, clearDownloads } = useLibrary().sync;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pcName, setPcName] = useState<string | null>();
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
          スマホに入れた曲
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
      </View>
      <Modal
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        visible={confirmDelete}
        onRequestClose={dismissDelete}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.scrim }}>
          <ScrollView
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'flex-end',
              padding: space[2],
            }}
          >
            <View
              accessibilityViewIsModal
              style={{
                backgroundColor: colors.surface,
                borderRadius: radii.dialog,
                padding: space[5],
                gap: space[3],
              }}
            >
              <Text
                accessibilityRole='header'
                style={[theme.text.sheetTitle, { color: colors.text }]}
              >
                スマホに入れた曲をすべて削除しますか？
              </Text>
              <Text
                style={[
                  theme.text.body,
                  { color: colors.textSub, marginBottom: space[3] },
                ]}
              >
                PCの曲は消えません。次の同期で、また受け取れます。
              </Text>
              <View style={{ gap: space[2] }}>
                <Button
                  label='すべて削除する'
                  kind='danger'
                  onPress={deleteAll}
                />
                <Button
                  label='キャンセル'
                  kind='secondary'
                  onPress={dismissDelete}
                />
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}
