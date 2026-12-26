import type { PhoneSong } from '@/library/phone-music';
import type { ContentHash, PcId, TrackId } from '@tonic/core/sync';

export type Move = Pick<PhoneSong, 'uri' | 'size' | 'dateModified'> & {
  sha256: ContentHash;
  trackId?: TrackId;
  verifiedPcId?: PcId;
};
function unchanged(song: PhoneSong, move: Move) {
  return (
    song.uri === move.uri &&
    song.size === move.size &&
    song.dateModified === move.dateModified
  );
}

type Ports = {
  pcId: PcId;
  originals(): Promise<PhoneSong[]>;
  hash(uri: string): Promise<ContentHash>;
  lookup(hashes: ContentHash[]): Promise<(TrackId | null)[]>;
  upload(song: PhoneSong, hash: ContentHash): Promise<TrackId | undefined>;
  save(moves: Move[]): Promise<void>;
  storedHash(move: Move): Promise<string | undefined | null>;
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

  return finishMoves(moves, [...records.values()], ports, check, ports.pcId);
}

export async function finishMoves(
  moves: Move[],
  pending: Move[],
  ports: Pick<
    Ports,
    'originals' | 'hash' | 'storedHash' | 'persist' | 'progress' | 'trash'
  >,
  check: () => void,
  pcId?: PcId,
) {
  check();
  const originals = new Map(
    (await ports.originals()).map((song) => [song.uri, song]),
  );
  const records = new Map(pending.map((move) => [move.uri, move]));
  const safe: Move[] = [];
  for (const [index, move] of moves.entries()) {
    check();
    ports.progress(
      '保存した曲を確認中：' + index + ' / ' + moves.length + ' 曲',
    );
    const song = originals.get(move.uri);
    if (!song || !unchanged(song, move)) {
      records.delete(move.uri);
      continue;
    }
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- verify one file at a time
    const stored = await ports.storedHash(move);
    check();
    if (
      stored === null ||
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- verify one file at a time
      (await ports.hash(move.uri)) !== move.sha256
    ) {
      records.delete(move.uri);
    } else if (stored === move.sha256) {
      const verified = { ...move, verifiedPcId: pcId ?? move.verifiedPcId };
      records.set(move.uri, verified);
      safe.push(verified);
    }
  }
  ports.persist([...records.values()]);
  check();
  if (!safe.length) return 0;
  const trashed = await ports.trash(safe);
  for (const uri of trashed) records.delete(uri);
  ports.persist([...records.values()]);
  return trashed.length;
}
