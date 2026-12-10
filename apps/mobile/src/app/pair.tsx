import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Linking, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Icon, IconButton } from '@/components/icon-button';
import { asksForLocalNetwork } from '@/sync/pc';
import { Scanner } from '@/sync/scanner';
import { usePairing } from '@/sync/use-pairing';
import { useAppTheme } from '@/theme/app-theme';

/** Pairs with a PC by its QR code, or by a tonic://pair link that opened the app. Closes once paired. */
export default function PairScreen() {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const { state, pairWith } = usePairing();
  const { offer } = useLocalSearchParams<{ offer?: string }>();

  // set by +native-intent when a tonic://pair link opened the app; tried again on coming back, e.g. from the settings
  useEffect(() => {
    if (!offer) return;
    void pairWith(offer);
    const back = AppState.addEventListener('change', (now) => {
      if (now === 'active') void pairWith(offer);
    });
    return () => back.remove();
  }, [offer, pairWith]);

  // a link can open this screen with nothing behind it; the sync tab checks the PC when it comes into view
  const close = () =>
    router.canGoBack() ? router.back() : router.replace('/sync');
  useEffect(() => {
    if (state.status === 'paired') close();
  }, [state.status]);

  const note = (text: string, color: string) => (
    <Text accessibilityLiveRegion='polite' style={[theme.text.body, { color }]}>
      {text}
    </Text>
  );

  return (
    <SafeAreaView
      style={{
        flex: 1,
        gap: space[4],
        paddingHorizontal: theme.layout.phonePaddingX,
        paddingBottom: space[4],
        backgroundColor: colors.bg,
      }}
    >
      <View
        style={{
          minHeight: theme.layout.phoneHeader,
          justifyContent: 'center',
          marginHorizontal: -space[3],
        }}
      >
        <IconButton symbol='close' label='閉じる' onPress={close} />
      </View>
      <Text
        accessibilityRole='header'
        style={[theme.text.title, { color: colors.text }]}
      >
        PCとつなぐ
      </Text>
      {note(
        'PCのTonicで「スマホをつなぐ」を開き、表示されたQRコードを枠に合わせてください。',
        colors.textSub,
      )}
      <Scanner onScanned={(data) => void pairWith(data)} />
      {state.status === 'connecting' &&
        note('PCにつないでいます…', colors.text)}
      {state.status === 'failed' && note(state.message, colors.danger)}
      {state.status === 'no-permission' && (
        <>
          {note(
            'PCとつなぐには、ローカルネットワークへのアクセスの許可が必要です。同じWi-FiにいるPCとつなぐためだけに使います。',
            colors.danger,
          )}
          <Button
            label='設定を開く'
            onPress={() => void Linking.openSettings()}
          />
        </>
      )}
      {state.status === 'scanning' && asksForLocalNetwork && (
        <View style={{ flexDirection: 'row', gap: space[2] }}>
          <Icon symbol='info' size={theme.icon.inline} color={colors.textSub} />
          <Text
            style={[theme.text.caption, { flex: 1, color: colors.textSub }]}
          >
            読み取ったあと、「付近のデバイス」の利用を許可してください。許可しないとPCと通信できません。
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}
