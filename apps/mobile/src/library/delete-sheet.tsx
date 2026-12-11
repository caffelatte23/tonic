import { Alert } from 'react-native';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { useLibrary } from '@/library/use-library';

import type { TrackId } from '@tonic/core/sync';

/** Asks whether to delete the songs, and deletes them. */
export function DeleteSheet({
  ids,
  album,
  onClose,
  onDeleted,
}: {
  ids: readonly TrackId[];
  /** The album's title, if the songs are all of an album. */
  album?: string;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { deleteSongs } = useLibrary().sync;
  const what =
    album !== undefined
      ? `「${album}」の ${ids.length}曲`
      : ids.length === 1
        ? 'この曲'
        : `${ids.length}曲`;
  return (
    <Sheet
      title={`${what}をスマホから削除しますか？`}
      text='PCの曲は消えません。次の同期でも受け取りません。戻すときは設定の「削除した曲を戻す」を使います。'
      onClose={onClose}
    >
      <Button
        label='削除する'
        kind='danger'
        onPress={() => {
          onClose();
          void deleteSongs(ids).then(
            (deleted) => {
              if (deleted) onDeleted?.();
              else Alert.alert('同期の処理が終わってから削除してください');
            },
            () => Alert.alert('曲を削除できませんでした'),
          );
        }}
      />
      <Button label='キャンセル' kind='secondary' onPress={onClose} />
    </Sheet>
  );
}
