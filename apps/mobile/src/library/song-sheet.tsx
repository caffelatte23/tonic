import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { DeleteSheet } from '@/library/delete-sheet';

import type { StoredSong } from '@/library/songs';

/** What can be done with a song; with `confirm`, only whether to delete it. */
export function SongSheet({
  track,
  confirm,
  onPlayNext,
  onSelect,
  onConfirm,
  onClose,
}: {
  track: StoredSong;
  confirm: boolean;
  onPlayNext: (track: StoredSong) => void;
  onSelect: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  if (confirm) return <DeleteSheet ids={[track.id]} onClose={onClose} />;
  return (
    <Sheet title={track.title} onClose={onClose}>
      <Button
        label='次に再生'
        onPress={() => {
          onClose();
          onPlayNext(track);
        }}
      />
      <Button label='選択' kind='secondary' onPress={onSelect} />
      <Button label='スマホから削除' kind='danger' onPress={onConfirm} />
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
