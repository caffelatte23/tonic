import { Children, isValidElement, type ReactNode } from 'react';
import { expect, test, vi } from 'vitest';

import { syncCaption } from '@/sync/sync-caption';
import { SyncLine } from '@/sync/sync-line';

import type { PcId, SyncTrack } from '@tonic/core/sync';
import type { ReactElement } from 'react';

vi.mock('react-native', () => ({
  FlatList: 'FlatList',
  Text: 'Text',
  View: 'View',
}));
vi.mock('@/components/button', () => ({ Button: 'Button' }));
vi.mock('@/components/icon-button', () => ({ Icon: 'Icon' }));
vi.mock('@/theme/app-theme', () => ({
  useAppTheme: () => ({ theme: { colors: {}, space: {}, text: {} } }),
}));

function textOf(node: ReactNode): string {
  return (
    Children.map(node, (child) => {
      if (typeof child === 'string' || typeof child === 'number') return child;
      if (
        !isValidElement<{
          children?: ReactNode;
          ListHeaderComponent?: ReactNode;
        }>(child)
      )
        return '';
      return textOf(child.props.ListHeaderComponent ?? child.props.children);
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
        remove: [],
      },
    },
    onStart: () => {},
    onRetry: () => {},
    onCancel: () => {},
    cancelling: false,
    onPair: () => {},
    onDone: () => {},
  });
  const renderPreview = preview.type as (props: unknown) => ReactElement;
  const text = textOf(renderPreview(preview.props));
  expect(text).toContain('2 曲を受け取り');
  expect(text).toContain('1 曲の情報を更新します。');
});

test('the status names the PC the phone is connected to', () => {
  expect(
    syncCaption({
      status: 'ready',
      pcId: 'test-pc' as PcId,
      pcName: 'Desk',
      plan: { add: [], transfer: [], metadata: [], remove: [] },
    }),
  ).toBe('Desk に接続済み');
  expect(syncCaption({ status: 'unpaired' })).toBe('未接続');
});
