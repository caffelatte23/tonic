import { Alert } from 'react-native';

import { Button } from '@/components/button';
import { Sheet } from '@/components/sheet';
import { useLibrary } from '@/library/use-library';

import type { StoredSong } from '@/library/songs';

/** What can be done with a song; with `confirm`, only whether to delete it. */
export function SongSheet({
  track,
  confirm,
  onPlayNext,
  onConfirm,
  onClose,
}: {
  track: StoredSong;
  confirm: boolean;
  onPlayNext: (track: StoredSong) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { deleteSongs } = useLibrary().sync;
  const cancel = (
    <Button label='キャンセル' kind='secondary' onPress={onClose} />
  );
  if (confirm)
    return (
      <Sheet
        title='この曲をスマホから削除しますか？'
        text='PCの曲は消えません。次の同期でも受け取りません。戻すときは設定の「削除した曲を戻す」を使います。'
        onClose={onClose}
      >
        <Button
          label='削除する'
          kind='danger'
          onPress={() => {
            onClose();
            void deleteSongs([track.id]).then(
              (deleted) => {
                if (!deleted)
                  Alert.alert('同期の処理が終わってから削除してください');
              },
              () => Alert.alert('曲を削除できませんでした'),
            );
          }}
        />
        {cancel}
      </Sheet>
    );
  return (
    <Sheet title={track.title} onClose={onClose}>
      <Button
        label='次に再生'
        onPress={() => {
          onClose();
          onPlayNext(track);
        }}
      />
      <Button label='スマホから削除' kind='danger' onPress={onConfirm} />
      {cancel}
    </Sheet>
  );
}
