import { Children, isValidElement, type ReactNode } from 'react';
import { expect, test, vi } from 'vitest';

import { syncCaption } from '@/sync/sync-caption';
import { SyncLine } from '@/sync/sync-line';

import type { PcId, SyncTrack } from '@tonic/core/sync';
import type { ReactElement } from 'react';

vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-file-system', () => ({}));
vi.mock('react-native', () => ({
  ScrollView: 'ScrollView',
  Text: 'Text',
  View: 'View',
}));

test('missing SD cards explain why sync stopped', () => {
  const noop = () => {};
  const view = { status: 'sd-missing' } as const;
  const line = SyncLine({
    view,
    onStart: noop,
    onRetry: noop,
    onCancel: noop,
    cancelling: false,
    onPair: noop,
    onDone: noop,
  });
  expect(textOf(line)).toContain('SD カードが見つかりません');
  expect(syncCaption(view)).toBe('SD カードが見つかりません');
});
vi.mock('@/components/button', () => ({ Button: 'Button' }));
vi.mock('@/components/icon-button', () => ({ Icon: 'Icon' }));
vi.mock('@/theme/app-theme', () => ({
  useAppTheme: () => ({
    theme: { colors: {}, icon: {}, radii: {}, sizes: {}, space: {}, text: {} },
  }),
}));

function textOf(node: ReactNode): string {
  return (
    Children.map(node, (child) => {
      if (typeof child === 'string' || typeof child === 'number') return child;
      if (
        !isValidElement<{
          children?: ReactNode;
        }>(child)
      )
        return '';
      if (typeof child.type === 'function') {
        const render = child.type as (props: unknown) => ReactElement;
        return textOf(render(child.props));
      }
      return textOf(child.props.children);
    })?.join('') ?? ''
  );
}

test('the preview reports files to receive and song info to update', () => {
  const tracks = [1, 2, 3].map((id) => ({ id }) as SyncTrack);
  const preview = SyncLine({
    view: {
      status: 'ready',
      pcId: 'test-pc' as PcId,
      pcName: 'Desk',
      plan: {
        add: [],
        transfer: tracks.slice(0, 2),
        metadata: tracks.slice(2),
      },
    },
    onStart: () => {},
    onRetry: () => {},
    onCancel: () => {},
    cancelling: false,
    onPair: () => {},
    onDone: () => {},
  });
  const text = textOf(preview);
  expect(text).toContain('2 曲を受け取ります（新規 0 曲）。');
  expect(text).toContain('1 曲の情報を更新します。');
  expect(text).not.toContain('削除');
});

test('the status names the PC the phone is connected to', () => {
  expect(
    syncCaption({
      status: 'ready',
      pcId: 'test-pc' as PcId,
      pcName: 'Desk',
      plan: { add: [], transfer: [], metadata: [] },
    }),
  ).toBe('Desk に接続済み');
  expect(syncCaption({ status: 'unpaired' })).toBe('未接続');
});

test.each([
  ['nothing changed', {}, '新しい曲や変わった曲はありません。'],
  ['only song info updated', { updated: 10 }, '10 曲の情報を更新しました。'],
  ['only plays sent', { playsSent: 3 }, '再生履歴を 3 件 PCへ送りました。'],
  ['songs received', { done: 2, total: 2 }, '2 曲を受け取りました。'],
] as const)('done reports %s', (_, changes, message) => {
  const view = {
    status: 'done' as const,
    done: 0,
    total: 0,
    failed: 0,
    bytes: 0,
    totalBytes: 0,
    updated: 0,
    playsSent: 0,
    ...changes,
  };
  const text = textOf(
    SyncLine({
      view,
      onStart: () => {},
      onRetry: () => {},
      onCancel: () => {},
      cancelling: false,
      onPair: () => {},
      onDone: () => {},
    }),
  );
  expect(text).toBe(`同期しました${message}`);
});
