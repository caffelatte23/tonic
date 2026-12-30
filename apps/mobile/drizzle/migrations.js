// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import m0000 from './0000_init.sql';
import m0001 from './0001_song_source.sql';
import m0002 from './0002_playlists.sql';
import m0003 from './0003_plays.sql';
import m0004 from './0004_sync_metadata.sql';
import m0005 from './0005_last_played.sql';
import m0006 from './0006_deleted_songs.sql';
import m0007 from './0007_phone_song_identity.sql';
import m0008 from './0008_song_storage.sql';
import m0009 from './0009_phone_plays.sql';
import m0010 from './0010_drafts.sql';
import m0011 from './0011_tag_edits.sql';
import m0012 from './0012_playlist_edits.sql';
import journal from './meta/_journal.json';

export default {
  journal,
  migrations: {
    m0000,
    m0001,
    m0002,
    m0003,
    m0004,
    m0005,
    m0006,
    m0007,
    m0008,
    m0009,
    m0010,
    m0011,
    m0012,
  },
};
