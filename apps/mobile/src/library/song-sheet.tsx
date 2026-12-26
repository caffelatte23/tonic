import { useState } from 'react';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { DeleteSheet } from '@/library/delete-sheet';
import { DraftSheet } from '@/library/draft-sheet';
import { isSynced, type Song } from '@/library/phone-music';

import { TagSheet, TagButton } from './tag-sheet';

/** What can be done with a song; with `confirm`, only whether to delete it. */
export function SongSheet({
  track,
  confirm,
  onPlayNext,
  onSelect,
  onConfirm,
  onClose,
}: {
  track: Song;
  confirm: boolean;
  onPlayNext: (track: Song) => void;
  onSelect: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [adding, setAdding] = useState(false);

  const [editing, setEditing] = useState(false);
  if (editing && !isSynced(track))
    return <TagSheet tracks={[track]} onClose={onClose} />;
  if (adding) return <DraftSheet selected={[track]} onClose={onClose} />;
  if (confirm && isSynced(track))
    return <DeleteSheet ids={[track]} onClose={onClose} />;
  return (
    <Sheet title={track.title} onClose={onClose}>
      <Button
        label='次に再生'
        onPress={() => {
          onClose();
          onPlayNext(track);
        }}
      />
      <Button
        label='プレイリストに追加'
        kind='secondary'
        onPress={() => setAdding(true)}
      />
      <Button label='選択' kind='secondary' onPress={onSelect} />
      {!isSynced(track) && <TagButton onPress={() => setEditing(true)} />}
      {isSynced(track) && (
        <Button label='スマホから削除' kind='danger' onPress={onConfirm} />
      )}
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
