import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { albumSongs, type AlbumLine } from '@/library/browse';
import { DeleteSheet } from '@/library/delete-sheet';
import { useLibrary } from '@/library/use-library';

/** What can be done with an album; with `confirm`, only whether to delete it. */
export function AlbumSheet({
  album,
  confirm,
  onConfirm,
  onClose,
}: {
  album: AlbumLine;
  confirm: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { songs } = useLibrary();
  if (confirm) {
    const tracks =
      songs.status === 'ready' ? albumSongs(songs.find, album.key) : [];
    if (!tracks.length) return null;
    return <DeleteSheet ids={tracks} album={album.title} onClose={onClose} />;
  }
  return (
    <Sheet title={album.title} onClose={onClose}>
      <Button label='スマホから削除' kind='danger' onPress={onConfirm} />
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
