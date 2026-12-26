import {
  listen,
  startListen,
  type Listen,
  type ListenEvent,
} from '@tonic/core/listen';

import { songKey } from '@/library/song-id';

import type { Song } from '@/library/phone-music';
import type { StoredPlay } from '@/library/songs';

/** What the native playlist is doing at the moment the player asks. */
type Look = {
  track: Song;
  /** The queue is at another place than at the last look. */
  changed: boolean;
  positionMs: number;
  /** Asked for, so also true while a song opens. */
  playing: boolean;
  loaded: boolean;
  repeatsOne: boolean;
};

/** A position and the time it is asked at do not match exactly; more than this ahead is a jump. */
const aheadMs = 1000;

/** The same for a song's end: the tags' length, the last position and the change to the next song are all a bit off. */
const endSlackMs = 2000;

/**
 * Turns what the player sees into plays and skips, by the rule of the PC. A song change or a seek made on the lock
 * screen or the headset is only seen afterwards, so why a song changed is worked out from the positions and the time.
 * `now` is in ms and must never be set back.
 */
export function countPlays(
  record: (track: Song, kind: StoredPlay['kind']) => void,
  now: () => number,
) {
  /** The song from its start until it ends or the listener leaves it; null until it is seen playing. */
  let pass: { track: Song; heard: Listen<Song['id']> } | null = null;
  let last = { positionMs: 0, at: 0, playing: false };

  const hear = (event: ListenEvent) => {
    if (!pass) return;
    const [heard, kind] = listen(pass.heard, event);
    pass.heard = heard;
    if (kind) record(pass.track, kind);
  };

  /** The song played to its end, so what was left of it at the last look was heard. */
  function end() {
    if (pass)
      hear({
        type: 'position',
        ms: pass.track.durationMs,
        maxStepMs: Infinity,
      });
    pass = null;
  }

  function leave() {
    hear({ type: 'leave' });
    pass = null;
  }

  return {
    refresh(track: Song) {
      if (pass && songKey(pass.track) === songKey(track)) pass.track = track;
    },
    end,
    leave,
    /** The song cannot be played any further: neither played nor skipped by that. */
    drop() {
      pass = null;
    },

    /** A new native playlist starts here. A pass that was not ended goes on in it. */
    open(positionMs: number, playing: boolean) {
      last = { positionMs, at: now(), playing };
    },

    seek(ms: number) {
      hear({ type: 'seek' });
      hear({ type: 'position', ms });
      last = { ...last, positionMs: ms, at: now() };
    },

    see({ track, changed, positionMs, playing, loaded, repeatsOne }: Look) {
      const at = now();
      const passedMs = last.playing ? at - last.at : 0;
      const maxStepMs = passedMs + aheadMs;
      /** If a song started since the last look: how far the one before it got by then. */
      const leftAtMs = last.positionMs + passedMs - positionMs;
      const ended =
        pass !== null && leftAtMs >= pass.track.durationMs - endSlackMs;
      // shortcut: one look sees one end, so a round or song that fits between two looks is not counted;
      // if Android ever holds the app back that long, the native side has to count
      if (changed || (repeatsOne && ended && positionMs < last.positionMs)) {
        if (ended) end();
        else {
          hear({ type: 'position', ms: leftAtMs, maxStepMs });
          leave();
        }
        last.positionMs = 0;
      }
      if (!pass && loaded && playing) {
        pass = { track, heard: startListen(track.id, track.durationMs) };
        hear({ type: 'position', ms: last.positionMs });
      }
      hear({ type: 'position', ms: positionMs, maxStepMs });
      last = { positionMs, at, playing };
    },
  };
}
