import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Text, View } from 'react-native';

import { Screen } from '@/components/screen';
import { useLibrary } from '@/library/use-library';
import { PlayerBar } from '@/player/player-bar';
import { SyncLine } from '@/sync/sync-line';
import { useAppTheme } from '@/theme/app-theme';

import type { SyncView } from '@/sync/use-sync';

const stateLabels: Partial<Record<SyncView['status'], string>> = {
  unpaired: '未接続',
  ready: 'PCに接続済み',
  running: '同期中',
  finishing: '同期中',
  done: '同期済み',
  'no-pc': 'PCが見つかりません',
  stopped: '中断',
  'no-room': '中断',
  'no-permission': '中断',
  failed: '中断',
};

export default function SyncScreen() {
  const { view, check, cancel, cancelling } = useLibrary().sync;
  const { theme } = useAppTheme();
  const caption =
    view.status === 'done' && view.failed ? '中断' : stateLabels[view.status];
  useFocusEffect(
    useCallback(() => {
      void check();
    }, [check]),
  );

  return (
    <View style={{ flex: 1 }}>
      <Screen
        title='同期'
        action={
          caption && (
            <Text
              style={[
                theme.text.caption,
                {
                  color: theme.colors.textSub,
                  flexShrink: 1,
                  textAlign: 'right',
                },
              ]}
            >
              {caption}
            </Text>
          )
        }
      >
        <SyncLine
          view={view}
          onStart={() => {
            if (view.status === 'ready') void check(view);
          }}
          onRetry={() => void check()}
          onCancel={cancel}
          cancelling={cancelling}
          onSettings={() => router.navigate('/settings')}
          onDone={() => router.navigate('/')}
        />
      </Screen>
      <PlayerBar />
    </View>
  );
}
