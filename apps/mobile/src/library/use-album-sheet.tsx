import { useState } from 'react';
import { Keyboard } from 'react-native';

import { AlbumSheet } from '@/library/album-sheet';
import { isAlbum, type Line } from '@/library/browse';

import type { AccessibilityActionEvent } from 'react-native';

/** What an album's row or tile can do besides opening it, and the sheet of that. Nothing for any other line. */
export function useAlbumSheet(line: Line) {
  const [sheet, setSheet] = useState<'actions' | 'confirm' | null>(null);
  if (!isAlbum(line) || line.phoneOnly) return { actions: {}, sheet: null };
  return {
    actions: {
      onLongPress: () => {
        Keyboard.dismiss();
        setSheet('actions');
      },
      accessibilityActions: [{ name: 'delete', label: 'スマホから削除' }],
      onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) => {
        if (nativeEvent.actionName === 'delete') setSheet('confirm');
      },
    },
    sheet: sheet && (
      <AlbumSheet
        album={line}
        confirm={sheet === 'confirm'}
        onConfirm={() => setSheet('confirm')}
        onClose={() => setSheet(null)}
      />
    ),
  };
}
