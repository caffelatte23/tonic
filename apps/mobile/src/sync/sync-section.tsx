import { bytes } from '@tonic/core/sync';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { useSync, type SyncView } from '@/sync/use-sync';
import { useAppTheme } from '@/theme/app-theme';

const again = 'もう一度「同期」を押すと、続きから始めます。';

/** What the last run came to, or why it did not start; null while nothing is to be said. */
function message(view: SyncView): { text: string; bad?: boolean } | null {
  switch (view.status) {
    case 'idle':
    case 'running':
      return null;
    case 'looking':
      return { text: 'PCを探しています…' };
    case 'done':
      if (view.total === 0)
        return { text: '完了しました。新しい曲や変わった曲はありません。' };
      return view.failed === 0
        ? { text: `完了しました。${view.done} 曲・${bytes(view.bytes)}` }
        : {
            text: `${view.done} 曲が入りました。${view.failed} 曲は受け取れませんでした。もう一度「同期」を押すと、残りだけ試します。`,
            bad: true,
          };
    case 'stopped':
      return {
        text: `PCとの接続が途中で切れました（${view.done} / ${view.total} 曲）。${again}`,
        bad: true,
      };
    case 'no-pc':
      return {
        text: 'PCが見つかりません。PCで Tonic が開いているか、同じWi-Fiにつながっているか確かめてください。',
        bad: true,
      };
    case 'no-room':
      return {
        text: `スマホの空きが足りません。${bytes(view.needBytes)} 必要ですが、空きは ${bytes(view.freeBytes)} です。PCの同期の画面で曲を減らすか、スマホの空きを増やしてください。`,
        bad: true,
      };
    case 'unpaired':
      return {
        text: 'PCとまだペアリングしていません。設定の「PC」からペアリングしてください。',
        bad: true,
      };
    case 'no-permission':
      return {
        text: 'PCとつなぐには、ローカルネットワークへのアクセスの許可が必要です。設定の「PC」から許可できます。',
        bad: true,
      };
    case 'failed':
      return { text: `同期できませんでした。${again}`, bad: true };
  }
}

/** The songs on the phone, and 「同期」 with its progress and result. */
export function SyncSection() {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const { view, songCount, start } = useSync();
  const said = message(view);
  const busy = view.status === 'looking' || view.status === 'running';
  return (
    <View style={{ gap: space[3] }}>
      <Text style={[theme.text.bodyLg, { color: colors.text }]}>
        スマホの曲 {songCount ?? '…'} 曲
      </Text>
      {view.status === 'running' && (
        <Progress
          share={view.totalBytes === 0 ? 0 : view.bytes / view.totalBytes}
          text={`${view.done} / ${view.total} 曲・${bytes(view.bytes)} / ${bytes(view.totalBytes)}`}
        />
      )}
      {said && (
        <Text
          accessibilityLiveRegion='polite'
          style={[
            theme.text.body,
            { color: said.bad ? colors.danger : colors.textSub },
          ]}
        >
          {said.text}
        </Text>
      )}
      {!busy && <Button label='同期' onPress={() => void start()} />}
    </View>
  );
}

function Progress({ share, text }: { share: number; text: string }) {
  const { theme } = useAppTheme();
  const { colors, radii, space } = theme;
  const percent = Math.min(100, Math.round(share * 100));
  return (
    <>
      <Text style={[theme.text.body, { color: colors.text }]}>{text}</Text>
      <View
        accessible
        accessibilityRole='progressbar'
        accessibilityLabel='同期'
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        style={{
          height: space[2],
          borderRadius: radii.pill,
          backgroundColor: colors.line,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: `${percent}%`,
            height: '100%',
            borderRadius: radii.pill,
            backgroundColor: colors.accent,
          }}
        />
      </View>
    </>
  );
}
