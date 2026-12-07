import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { Button } from '@/components/button';
import { Scanner } from '@/sync/scanner';
import { usePcLink, type PcLink } from '@/sync/use-pc-link';
import { useAppTheme } from '@/theme/app-theme';

/** 設定's PC section: pairs by the PC's QR code (or a tonic://pair link), then shows whether the PC still answers. */
export function PcSection() {
  const { theme } = useAppTheme();
  const { link, check, pairWith } = usePcLink();
  const [scanning, setScanning] = useState(false);
  const { offer } = useLocalSearchParams<{ offer?: string }>();

  // set by +native-intent when a tonic://pair link opened the app
  useEffect(() => {
    if (!offer) return;
    router.setParams({ offer: undefined });
    void pairWith(offer);
  }, [offer, pairWith]);

  return (
    <View style={{ gap: theme.space[3] }}>
      <Text
        accessibilityRole='header'
        style={[theme.text.section, { color: theme.colors.text }]}
      >
        PC
      </Text>
      <LinkStatus
        link={link}
        onScan={() => setScanning(true)}
        onRetry={() => void check()}
      />
      {scanning && (
        <Scanner
          onScanned={(data) => {
            setScanning(false);
            void pairWith(data);
          }}
          onClose={() => setScanning(false)}
        />
      )}
    </View>
  );
}

function LinkStatus({
  link,
  onScan,
  onRetry,
}: {
  link: PcLink;
  onScan: () => void;
  onRetry: () => void;
}) {
  const { theme } = useAppTheme();
  const { colors } = theme;
  const note = (text: string, color = colors.textSub) => (
    <Text style={[theme.text.body, { color }]}>{text}</Text>
  );

  switch (link.status) {
    case 'loading':
    case 'connecting':
      return note('PCにつないでいます…');
    case 'paired':
      return (
        <Text style={[theme.text.bodyLg, { color: colors.text }]}>
          ペアリング済み：{link.pcName}
        </Text>
      );
    case 'lost':
      return (
        <>
          {note(
            `PC（${link.pcName}）が見つかりません。PCで Tonic が開いているか、同じWi-Fiにつながっているか確かめてください。`,
            colors.danger,
          )}
          <Button label='もう一度試す' onPress={onRetry} />
          <Button kind='secondary' label='ペアリングし直す' onPress={onScan} />
        </>
      );
    case 'no-permission':
      return (
        <>
          {note(
            'PCとつなぐには、ローカルネットワークへのアクセスの許可が必要です。同じWi-FiにいるPCとつなぐためだけに使います。',
            colors.danger,
          )}
          <Button label='もう一度試す' onPress={onRetry} />
          <Button
            kind='secondary'
            label='設定を開く'
            onPress={() => void Linking.openSettings()}
          />
        </>
      );
    case 'unpaired':
    case 'failed':
      return (
        <>
          {link.status === 'failed'
            ? note(link.message, colors.danger)
            : note(
                'PCの Tonic の 設定 → スマホ に出るQRコードを読み取ります。',
              )}
          <Button label='PCとペアリング' onPress={onScan} />
        </>
      );
  }
}
