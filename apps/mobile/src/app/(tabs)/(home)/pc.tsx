import { router } from 'expo-router';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useLibrary } from '@/library/use-library';
import { useSettingsPc } from '@/sync/use-settings-pc';
import { useAppTheme } from '@/theme/app-theme';

export default function PcScreen() {
  const pc = useSettingsPc();
  const {
    sync: { unpair, lastSyncAt },
  } = useLibrary();
  const { theme } = useAppTheme();
  const { colors, space, sizes, layout } = theme;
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
                if (removed) router.back();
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
  const body = [theme.text.body, { color: colors.text }];
  const caption = [theme.text.caption, { color: colors.textSub }];

  const details = [
    ['名前', pc ?? '—'],
    ['状態', pc ? 'つながっています' : '未接続'],
    [
      '最後の同期',
      lastSyncAt === null
        ? '未同期'
        : new Date(lastSyncAt).toLocaleString('ja-JP', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }),
    ],
  ];
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: layout.phonePaddingX, gap: space[7] }}
    >
      {pc !== undefined && (
        <View>
          {details.map(([label, value]) => (
            <View
              key={label}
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
              <Text style={caption}>{label}</Text>
              <Text
                style={[
                  body,
                  label === '最後の同期' && theme.text.data,
                  { flexShrink: 1 },
                ]}
              >
                {value}
              </Text>
            </View>
          ))}
        </View>
      )}
      <View>
        <Pressable
          accessibilityRole='button'
          style={row}
          onPress={() => router.push('/pair')}
        >
          <Text style={body}>つなぎ直す</Text>
        </Pressable>
        {pc != null && (
          <>
            <Pressable
              accessibilityRole='button'
              style={row}
              onPress={confirmUnpair}
            >
              <Text style={[body, { color: colors.danger }]}>
                接続を解除する
              </Text>
            </Pressable>
            <Text style={caption}>
              解除しても、スマホに入っている曲はそのまま聴けます。
            </Text>
          </>
        )}
      </View>
    </ScrollView>
  );
}
