import type { PhoneSong } from '@/library/phone-music';

export type PhoneChoice = {
  mode: 'off' | 'all' | 'folders';
  folders: string[];
};

type Location = Pick<PhoneSong, 'relativePath' | 'volume'>;

// The trailing slash keeps prefix matches on path boundaries, including the volume.
export function folderOf(song: Location) {
  const path = song.relativePath?.replace(/^\/+|\/+$/g, '');
  return song.volume + '/' + (path ? path + '/' : '');
}

function validFolder(value: unknown) {
  return (
    typeof value === 'string' &&
    value.endsWith('/') &&
    value
      .slice(0, -1)
      .split('/')
      .every((part) => part && part !== '.' && part !== '..')
  );
}

export function parseChoice(raw: string | null): PhoneChoice {
  if (raw === 'all') return { mode: 'all', folders: [] };
  if (raw) {
    try {
      const { mode, folders } = JSON.parse(raw);
      if (
        (mode === 'all' || mode === 'off' || mode === 'folders') &&
        Array.isArray(folders) &&
        folders.every(validFolder)
      )
        return { mode, folders };
    } catch {
      // A damaged preference must never enable device music.
    }
  }
  return { mode: 'off', folders: [] };
}

export function toggleFolder(folders: string[], key: string) {
  if (folders.includes(key)) return folders.filter((folder) => folder !== key);
  if (folders.some((folder) => key.startsWith(folder))) return folders;
  return [...folders.filter((folder) => !folder.startsWith(key)), key];
}

export function selectedSongs<T extends Location>(
  songs: T[],
  choice: PhoneChoice,
) {
  if (choice.mode === 'all') return songs;
  if (choice.mode === 'off') return [];
  return songs.filter((song) => {
    const key = folderOf(song);
    return choice.folders.some((folder) => key.startsWith(folder));
  });
}

export function folderRows(
  songs: PhoneSong[],
  folders: string[],
  parent: string,
) {
  const rows = new Map<
    string,
    { key: string; count: number; hasChildren: boolean }
  >();
  function add(path: string, count: number) {
    if (!path.startsWith(parent) || path === parent) return;
    const key = path.slice(0, path.indexOf('/', parent.length) + 1);
    const row = rows.get(key) ?? { key, count: 0, hasChildren: false };
    row.count += count;
    row.hasChildren ||= path !== key;
    rows.set(key, row);
  }
  for (const song of songs) add(folderOf(song), 1);
  for (const folder of folders) add(folder, 0);
  return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key, 'ja'));
}
