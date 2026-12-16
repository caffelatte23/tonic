import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { DeleteSheet } from '@/library/delete-sheet';
import { isSynced, type Song } from '@/library/phone-music';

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
      {isSynced(track) && (
        <>
          <Button label='選択' kind='secondary' onPress={onSelect} />
          <Button label='スマホから削除' kind='danger' onPress={onConfirm} />
        </>
      )}
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
