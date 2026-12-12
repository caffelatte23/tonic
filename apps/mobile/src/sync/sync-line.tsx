import { bytes } from '@tonic/core/sync';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { Button } from '@/components/button';
import { Icon } from '@/components/icon-button';
import { songKey } from '@/library/song-id';
import { useAppTheme } from '@/theme/app-theme';

import type { SyncPlan } from '@/sync/run';
import type { SyncView } from '@/sync/use-sync';
import type { ReactNode } from 'react';
import type { ListRenderItem } from 'react-native';

const removalLabels = {
  'removed-on-pc': 'PCから消した',
  deselected: '同期から外した',
};

const again = 'もう一度確認すると、続きから同期できます。';
const stopped = '同期が途中で止まりました';

function statusMessage(
  view: Exclude<SyncView, { status: 'ready' | 'running' | 'finishing' }>,
) {
  switch (view.status) {
    case 'unchecked':
      return { title: '同期する内容を確認しましょう', icon: 'sync' } as const;
    case 'looking':
      return { title: 'PCを探しています…', icon: 'desktop_windows' } as const;
    case 'unpaired':
      return {
        title: 'PCとつなぎましょう',
        icon: 'link',
        text: 'PCのTonicで「スマホをつなぐ」を開き、表示されたQRコードを読み取ります。',
      } as const;
    case 'no-pc':
      return {
        title: 'PCが見つかりません',
        icon: 'desktop_access_disabled',
        text: '次の点を確かめて、もう一度探してください。PCの接続先や接続方法が変わったときは、「PCとつなぎ直す」からペアリング画面を開いてください。',
      } as const;
    case 'no-permission':
      return {
        title: stopped,
        icon: 'sync_problem',
        text: 'PCとつなぐには、ローカルネットワークへのアクセスの許可が必要です。設定から許可してください。',
      } as const;
    case 'no-room':
      return {
        title: stopped,
        icon: 'sync_problem',
        text: `スマホの空きが足りません。${bytes(view.needBytes)} 必要ですが、空きは ${bytes(view.freeBytes)} です。`,
      } as const;
    case 'failed':
      return {
        title: stopped,
        icon: 'sync_problem',
        text: `同期できませんでした。${again}`,
      } as const;
    case 'stopped':
      return {
        title: stopped,
        icon: 'sync_problem',
        text: view.cancelled
          ? `同期を中止しました（${view.done} / ${view.total} 曲）。${again}`
          : `PCとの接続が途中で切れました（${view.done} / ${view.total} 曲）。${again}`,
      } as const;
    case 'done': {
      const changes = [
        view.done && `${view.done} 曲を受け取りました。`,
        view.removed && `${view.removed} 曲を削除しました。`,
        view.updated && `${view.updated} 曲の情報を更新しました。`,
        view.playsSent && `再生履歴を ${view.playsSent} 件 PCへ送りました。`,
        view.failed && `${view.failed} 曲を受け取れませんでした。${again}`,
      ]
        .filter(Boolean)
        .join('\n');
      return view.failed
        ? ({
            title: stopped,
            icon: 'sync_problem',
            text: changes,
          } as const)
        : ({
            title: '同期しました',
            icon: 'check',
            text: changes || '新しい曲や変わった曲はありません。',
          } as const);
    }
  }
}

export function SyncLine({
  view,
  onStart,
  onRetry,
  onCancel,
  cancelling,
  onPair,
  onDone,
}: {
  view: SyncView;
  onStart: () => void;
  onRetry: () => void;
  onCancel: () => void;
  cancelling: boolean;
  onPair: () => void;
  onDone: () => void;
}) {
  if (view.status === 'ready') return <Preview view={view} onStart={onStart} />;
  if (view.status === 'running' || view.status === 'finishing')
    return <Running view={view} onCancel={onCancel} cancelling={cancelling} />;
  return (
    <Result view={view} onRetry={onRetry} onPair={onPair} onDone={onDone} />
  );
}

const renderRemoval: ListRenderItem<SyncPlan['remove'][number]> = ({
  item,
}) => <Removal item={item} />;

function Removal({
  item: { song, reason },
}: {
  item: SyncPlan['remove'][number];
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: space[2],
        paddingVertical: space[3],
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
      }}
    >
      <Text style={[theme.text.body, { color: colors.text }]}>
        {song.title}
        {song.artist ? ` · ${song.artist}` : ''}
      </Text>
      <Text style={[theme.text.caption, { color: colors.textSub }]}>
        {reason ? removalLabels[reason] : '理由はPCから届いていません'}
      </Text>
    </View>
  );
}

function Preview({
  view: { plan, changed },
  onStart,
}: {
  view: Extract<SyncView, { status: 'ready' }>;
  onStart: () => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  return (
    <View style={{ flex: 1, gap: space[3], paddingBottom: space[4] }}>
      <FlatList
        data={plan.remove}
        keyExtractor={({ song }) => songKey(song)}
        ListHeaderComponent={
          <View style={{ gap: space[3], paddingBottom: space[3] }}>
            <Text style={[theme.text.bodyLg, { color: colors.text }]}>
              {`${plan.transfer.length} 曲を受け取り（新規 ${plan.add.length} 曲）、${plan.remove.length} 曲を削除します。`}
              {plan.metadata.length > 0 &&
                `\n${plan.metadata.length} 曲の情報を更新します。`}
              {'\n'}再生履歴をPCへ送ります。
            </Text>
            {changed && (
              <Text
                accessibilityLiveRegion='polite'
                style={[theme.text.body, { color: colors.text }]}
              >
                同期する内容が変わりました。もう一度確認してください。
              </Text>
            )}
            {plan.remove.length > 0 && (
              <Text
                accessibilityRole='header'
                style={[
                  theme.text.section,
                  { color: colors.text, marginTop: space[4] },
                ]}
              >
                削除される曲
              </Text>
            )}
          </View>
        }
        renderItem={renderRemoval}
      />
      <Button label='同期する' onPress={onStart} />
    </View>
  );
}

function Running({
  view,
  onCancel,
  cancelling,
}: {
  view: Extract<SyncView, { status: 'running' | 'finishing' }>;
  onCancel: () => void;
  cancelling: boolean;
}) {
  const { theme } = useAppTheme();
  const share =
    view.totalBytes > 0
      ? view.bytes / view.totalBytes
      : view.total
        ? view.done / view.total
        : 0;
  return (
    <View
      style={{ flex: 1, gap: theme.space[3], paddingBottom: theme.space[4] }}
    >
      <ScrollView
        contentContainerStyle={{
          gap: theme.space[5],
          paddingVertical: theme.space[10],
        }}
      >
        <Status
          icon='sync'
          title={
            view.status === 'finishing'
              ? '同期を仕上げています'
              : '同期しています'
          }
          accent
        >
          {view.status === 'running' &&
            (view.title ? `「${view.title}」を受け取っています。\n` : '') +
              (view.cancellable
                ? '削除する曲は、受け取りが終わってから消します。'
                : '受け取りに必要な空き容量を確保してから同期します。')}
        </Status>
        <Progress
          share={share}
          text={`${view.done} / ${view.total} 曲・${bytes(view.bytes)} / ${bytes(view.totalBytes)}`}
        />
      </ScrollView>
      {view.status === 'running' && view.cancellable && (
        <Button
          label={cancelling ? '中止しています…' : '中止する'}
          kind='secondary'
          onPress={onCancel}
          disabled={cancelling}
        />
      )}
    </View>
  );
}

/** The main button under a result: what gets the sync going again from there. */
function nextStep(
  status: SyncView['status'],
  { onPair, onRetry }: { onPair: () => void; onRetry: () => void },
) {
  switch (status) {
    case 'unchecked':
      return { label: '同期する内容を確認する', onPress: onRetry };
    case 'unpaired':
      return { label: 'PCとつなぐ', onPress: onPair };
    case 'no-permission':
      return {
        label: '設定を開く',
        onPress: () => void Linking.openSettings(),
      };
    case 'no-pc':
      return { label: 'もう一度探す', onPress: onRetry };
    default:
      return { label: 'もう一度確認する', onPress: onRetry };
  }
}

function Result({
  view,
  onRetry,
  onPair,
  onDone,
}: {
  view: Exclude<SyncView, { status: 'ready' | 'running' | 'finishing' }>;
  onRetry: () => void;
  onPair: () => void;
  onDone: () => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const status = statusMessage(view);
  const unpaired = view.status === 'unpaired';
  const offline = view.status === 'no-pc';
  const done = view.status === 'done' && view.failed === 0;
  return (
    <View style={{ flex: 1, gap: space[3], paddingBottom: space[4] }}>
      <ScrollView
        contentContainerStyle={{
          gap: space[5],
          paddingVertical: space[10],
        }}
      >
        <Status
          title={status.title}
          icon={status.icon}
          loading={view.status === 'looking'}
          accent={done}
        >
          {'text' in status && status.text}
        </Status>
        {offline && (
          <View>
            {[
              'PCでTonicが起動している',
              'スマホとPCが同じネットワークにつながっている',
              'このアプリにローカルネットワークへのアクセスが許可されている',
            ].map((line) => (
              <Text
                key={line}
                style={[
                  theme.text.body,
                  {
                    color: colors.text,
                    paddingVertical: space[3],
                    borderBottomWidth: 1,
                    borderBottomColor: colors.line,
                  },
                ]}
              >
                {line}
              </Text>
            ))}
          </View>
        )}
      </ScrollView>
      {view.status !== 'looking' &&
        (done ? (
          <Button label='ライブラリへ' onPress={onDone} kind='secondary' />
        ) : (
          <Button {...nextStep(view.status, { onPair, onRetry })} />
        ))}
      {unpaired && (
        <Text
          style={[
            theme.text.caption,
            { color: colors.textSub, textAlign: 'center' },
          ]}
        >
          スマホとPCを同じWi-Fiにつないでおいてください
        </Text>
      )}
      {offline && (
        <Button label='PCとつなぎ直す' onPress={onPair} kind='secondary' />
      )}
    </View>
  );
}

function Status({
  title,
  icon,
  loading,
  accent,
  children,
}: {
  title: string;
  icon: Parameters<typeof Icon>[0]['symbol'];
  loading?: boolean;
  accent?: boolean;
  children?: ReactNode;
}) {
  const { theme } = useAppTheme();
  const { colors, radii, space, sizes } = theme;
  const color = accent ? colors.accent : colors.textSub;
  return (
    <View style={{ alignItems: 'center', gap: space[3] }}>
      <View
        style={{
          width: sizes.emptyIcon,
          aspectRatio: 1,
          borderRadius: radii.pill,
          borderWidth: 1,
          borderColor: accent ? colors.accent : colors.control,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {loading ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <Icon symbol={icon} size={theme.icon.header} color={color} />
        )}
      </View>
      <Text
        accessibilityRole='header'
        accessibilityLiveRegion='polite'
        style={[
          theme.text.titleDetail,
          { color: colors.text, textAlign: 'center' },
        ]}
      >
        {title}
      </Text>
      {children && (
        <Text
          style={[
            theme.text.body,
            { color: colors.textSub, textAlign: 'center' },
          ]}
        >
          {children}
        </Text>
      )}
    </View>
  );
}

function Progress({ share, text }: { share: number; text: string }) {
  const { theme } = useAppTheme();
  const { colors, radii, space } = theme;
  const percent = Math.min(100, Math.round(share * 100));
  return (
    <>
      <Text
        style={[
          theme.text.body,
          { color: colors.textSub, textAlign: 'center' },
        ]}
      >
        {text}
      </Text>
      <View
        accessible
        accessibilityRole='progressbar'
        accessibilityLabel='同期'
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        style={{
          height: space[1],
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
