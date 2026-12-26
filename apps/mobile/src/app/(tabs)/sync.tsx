import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { Screen } from '@/components/screen';
import { useLibrary } from '@/library/use-library';
import { PlayerBar } from '@/player/player-bar';
import { syncCaption } from '@/sync/sync-caption';
import { SyncLine } from '@/sync/sync-line';
import { useAppTheme } from '@/theme/app-theme';

export default function SyncScreen() {
  const { view, check, outgoing, send, cancel, cancelling } = useLibrary().sync;
  const { theme } = useAppTheme();
  const caption = syncCaption(view);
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
        {view.status === 'ready' && outgoing && (
          <View style={{ gap: theme.space[2], padding: theme.space[4] }}>
            <Text style={[theme.text.caption, { color: theme.colors.text }]}>
              {outgoing.message ??
                `PC にないスマホの曲：${outgoing.songs.length} 曲`}
            </Text>
            {outgoing.sending ? (
              <Button label='中止' disabled={cancelling} onPress={cancel} />
            ) : (
              outgoing.songs.length > 0 && (
                <Button label='PC へ送る' onPress={() => void send()} />
              )
            )}
          </View>
        )}
        {!outgoing?.sending && (
          <SyncLine
            view={view}
            onStart={() => {
              if (view.status === 'ready') void check(view);
            }}
            onRetry={() => void check()}
            onCancel={cancel}
            cancelling={cancelling}
            onPair={() => router.push('/pair')}
            onDone={() => router.navigate('/library')}
          />
        )}
      </Screen>
      <PlayerBar />
    </View>
  );
}
