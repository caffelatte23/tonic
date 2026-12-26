import type { PhoneSong } from '@/library/phone-music';
import type { ContentHash, TrackId } from '@tonic/core/sync';

export type Move = Pick<PhoneSong, 'uri' | 'size' | 'dateModified'> & {
  sha256: ContentHash;
  trackId?: TrackId;
};
function unchanged(song: PhoneSong, move: Move) {
  return (
    song.uri === move.uri &&
    song.size === move.size &&
    song.dateModified === move.dateModified
  );
}

type Ports = {
  hash(uri: string): Promise<ContentHash>;
  lookup(hashes: ContentHash[]): Promise<(TrackId | null)[]>;
  upload(song: PhoneSong, hash: ContentHash): Promise<TrackId | undefined>;
  save(moves: Move[]): Promise<void>;
  storedHash(move: Move): Promise<string | undefined>;
  trash(moves: Move[]): Promise<string[]>;
  persist(moves: Move[]): void;
  progress(message: string): void;
};

// Keep one stream open at a time and stop before handing anything to Android on failure.
export async function moveSongs(
  songs: PhoneSong[],
  pending: Move[],
  ports: Ports,
  signal: AbortSignal,
) {
  const check = () => {
    if (signal.aborted) throw new Error('Cancelled');
  };
  const records = new Map(pending.map((move) => [move.uri, move]));
  const persist = () => ports.persist([...records.values()]);
  const moves: Move[] = [];
  for (const song of songs) {
    check();
    ports.progress(
      '曲を確認中：' + moves.length + ' / ' + songs.length + ' 曲',
    );
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- stream one file at a time
    const sha256 = await ports.hash(song.uri);
    const { uri, size, dateModified } = song;
    const old = records.get(uri);
    if (old && (!unchanged(song, old) || sha256 !== old.sha256)) {
      records.delete(uri);
      persist();
      continue;
    }
    const move = { uri, size, dateModified, sha256 };
    records.set(uri, move);
    moves.push(move);
    persist();
  }
  check();
  if (!moves.length) return 0;
  const ids = await ports.lookup(moves.map((move) => move.sha256));
  const sources = new Map(songs.map((song) => [song.uri, song]));
  const known = new Map<ContentHash, TrackId>();
  for (const [i, move] of moves.entries()) {
    check();
    ports.progress('PC に送信中：' + i + ' / ' + moves.length + ' 曲');
    const id =
      ids[i] ??
      known.get(move.sha256) ??
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- uploads share a connection
      (await ports.upload(sources.get(move.uri)!, move.sha256));
    if (!id) throw new Error('No track id');
    known.set(move.sha256, id);
    move.trackId = id;
    persist();
  }
  check();
  await ports.save(moves);
  const safe: Move[] = [];
  for (const [index, move] of moves.entries()) {
    check();
    ports.progress(
      '保存した曲を確認中：' + index + ' / ' + moves.length + ' 曲',
    );
    if (
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- verify both files before consent
      (await ports.storedHash(move)) === move.sha256 &&
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- verify both files before consent
      (await ports.hash(move.uri)) === move.sha256
    )
      safe.push(move);
  }
  check();
  const trashed = safe.length ? await ports.trash(safe) : [];
  for (const move of moves) records.delete(move.uri);
  persist();
  return trashed.length;
}
