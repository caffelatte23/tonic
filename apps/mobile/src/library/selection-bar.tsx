import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { DraftButton } from '@/library/draft-sheet';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

import { TagButton, TagSheet } from './tag-sheet';

import type { PhoneSong } from '@/library/phone-music';
import type { Selection } from '@/library/selection';

/** Below a list whose songs are being selected: how many are, and what to do with them. */
export function SelectionBar({
  selection,
  phone,
  synced,
  onCancel,
  onDelete,
}: {
  selection: Selection;
  phone: PhoneSong[];
  synced: number;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState<PhoneSong[]>();
  const { sync } = useLibrary();
  const { theme } = useAppTheme();
  const { colors, space, layout } = theme;
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: space[3],
        paddingHorizontal: layout.phonePaddingX,
        paddingVertical: space[2],
        borderTopWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
    >
      <Text
        accessibilityLiveRegion='polite'
        style={[theme.text.body, { flexGrow: 1, color: colors.text }]}
      >
        {selection.size}曲を選択中
      </Text>
      <Button label='キャンセル' kind='secondary' compact onPress={onCancel} />
      {selection.size > 0 && (
        <DraftButton selection={selection} onDone={onCancel} />
      )}
      {editing && (
        <TagSheet
          tracks={editing}
          onDone={onCancel}
          onClose={() => setEditing(undefined)}
        />
      )}
      {phone.length > 0 && synced === 0 && (
        <TagButton compact onPress={() => setEditing(phone)} />
      )}
      {phone.length > 0 && (
        <Button
          label='Tonic の保存場所へ移す'
          compact
          disabled={!!sync.moving || synced > 0}
          onPress={() => {
            onCancel();
            void sync.move(phone);
          }}
        />
      )}
      {synced > 0 && (
        <Button
          label='削除'
          kind='danger'
          compact
          disabled={phone.length > 0}
          onPress={onDelete}
        />
      )}
    </View>
  );
}

export function MoveStatus() {
  const { sync, phone } = useLibrary();
  const { theme } = useAppTheme();
  const resume = sync.pending.length > 0 && phone.status === 'ready';
  const retry = sync.originals > 0 && phone.status === 'ready';
  if (!sync.moving && !sync.result && !resume && !retry) return null;
  return (
    <View style={{ padding: theme.space[3], gap: theme.space[2] }}>
      {!!(sync.moving || sync.result) && (
        <Text
          accessibilityLiveRegion='polite'
          style={[theme.text.body, { color: theme.colors.text }]}
        >
          {sync.moving || sync.result}
        </Text>
      )}
      {sync.moving ? (
        <Button
          compact
          label='中止'
          disabled={sync.confirming || sync.cancelling}
          onPress={sync.cancel}
        />
      ) : (
        <>
          {retry && (
            <>
              <Text style={[theme.text.body, { color: theme.colors.text }]}>
                移した曲の元のファイルが {sync.originals} 曲残っています
              </Text>
              <Button compact label='ゴミ箱へ移す' onPress={sync.retryTrash} />
            </>
          )}
          {resume && (
            <Button
              compact
              label='移動を再開'
              onPress={() => sync.resume(phone.scanned)}
            />
          )}
          {!!sync.result && (
            <Button
              compact
              kind='secondary'
              label='閉じる'
              onPress={sync.dismiss}
            />
          )}
        </>
      )}
    </View>
  );
}
