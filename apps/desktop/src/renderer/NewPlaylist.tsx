import {
  collator,
  evaluate,
  newSmartQuery,
  type PlaylistId,
  type SmartQuery,
} from '@tonic/core';
import { useCallback, useMemo, useState, type FormEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button, input } from '../../styled-system/recipes';
import { maxPlaylistName, type TrackRow } from '../preload/bridge.ts';
import { Input } from '../ui/input.ts';
import { Radio } from '../ui/radio.ts';
import { Cover } from './Cover.tsx';
import { createFromDraft, untitled, type Draft } from './newPlaylist.ts';
import { RuleEditor } from './SmartPlaylist.tsx';
import { Pick } from './Sync.tsx';

const label = css({ textStyle: 'label', display: 'block', mb: '2' });
const sub = css({ color: 'textSub' });
const ellipsis = css({ truncate: true });
const kinds = [
  [
    'smart',
    '条件で自動的に集める（スマートプレイリスト）',
    '条件に合う曲が、あとから増えたり減ったりします',
  ],
  ['manual', '自分で曲を選ぶ', null],
] as const;
// enough to tell whether the rule picks what the user meant
const previewSize = 5;

/**
 * The new-playlist screen: name, kind, rule and the songs it would pick. Everything stays in this screen's
 * state until 「作成」; 「キャンセル」 or leaving drops it.
 */
export function NewPlaylist({
  tracks,
  onCreated,
  onCancel,
}: {
  tracks: TrackRow[];
  onCreated: (id: PlaylistId) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({
    name: '',
    kind: 'smart',
    query: newSmartQuery,
    sync: true,
  });
  const [busy, setBusy] = useState(false);
  const setName = useCallback(
    (name: string) => setDraft((d) => ({ ...d, name })),
    [],
  );
  const setKind = useCallback(
    (kind: unknown) =>
      setDraft((d) => ({ ...d, kind: kind === 'manual' ? 'manual' : 'smart' })),
    [],
  );
  const setQuery = useCallback(
    (query: SmartQuery) => setDraft((d) => ({ ...d, query })),
    [],
  );
  const setSync = useCallback(
    (_: string, sync: boolean) => setDraft((d) => ({ ...d, sync })),
    [],
  );
  const create = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setBusy(true);
      try {
        onCreated(await createFromDraft(draft, window.tonic));
      } finally {
        setBusy(false);
      }
    },
    [draft, onCreated],
  );

  const genres = useMemo(
    () =>
      [
        ...new Set(tracks.flatMap((t) => (t.genre === null ? [] : [t.genre]))),
      ].toSorted(collator.compare),
    [tracks],
  );
  const smart = draft.kind === 'smart';
  const picked = useMemo(
    // the time of the last reload or edit is 'now', as on a smart playlist's own screen
    // oxlint-disable-next-line react/purity -- see above
    () => (smart ? evaluate(tracks, draft.query, Date.now()) : []),
    [tracks, draft.query, smart],
  );
  const preview = useMemo(() => {
    const byId = new Map(tracks.map((t) => [t.id, t]));
    return picked.slice(0, previewSize).flatMap((id) => byId.get(id) ?? []);
  }, [picked, tracks]);

  return (
    <section
      aria-labelledby='new-playlist'
      className={css({ flex: '1', minH: '[0]', overflowY: 'auto' })}
    >
      <p className={cx(sub, css({ textStyle: 'caption', mb: '1' }))}>
        プレイリスト / 新規作成
      </p>
      <h1 id='new-playlist' className={css({ textStyle: 'title', mb: '6' })}>
        {untitled}
      </h1>
      <div
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          gap: '8',
        })}
      >
        <form
          onSubmit={create}
          className={css({
            flex: '[1 1 28rem]',
            maxW: '[48rem]',
            display: 'flex',
            flexDirection: 'column',
            gap: '6',
          })}
        >
          <div>
            <label htmlFor='new-name' className={label}>
              名前
            </label>
            <Input.Root
              id='new-name'
              value={draft.name}
              placeholder={untitled}
              maxLength={maxPlaylistName}
              onValueChange={setName}
              className={cx(input(), css({ w: 'full', maxW: '[26rem]' }))}
            />
          </div>
          <div>
            <h2 id='new-kind' className={label}>
              作り方
            </h2>
            <Radio.Group
              aria-labelledby='new-kind'
              value={draft.kind}
              onValueChange={setKind}
              className={css({
                display: 'flex',
                flexDirection: 'column',
                gap: '3',
              })}
            >
              {kinds.map(([value, text, note]) => (
                <label
                  key={value}
                  className={css({
                    display: 'grid',
                    gridTemplateColumns: '[auto 1fr]',
                    alignItems: 'center',
                    columnGap: '3',
                    cursor: 'pointer',
                  })}
                >
                  <Radio.Root
                    value={value}
                    className={css({
                      display: 'inline-flex',
                      p: '1',
                      borderWidth: '1px',
                      borderColor: 'control',
                      rounded: 'pill',
                      cursor: 'pointer',
                      _checked: { borderColor: 'accent' },
                    })}
                  >
                    <Radio.Indicator
                      keepMounted
                      className={css({
                        p: '1',
                        rounded: 'pill',
                        bg: 'accent',
                        '[data-unchecked] > &': { visibility: 'hidden' },
                      })}
                    />
                  </Radio.Root>
                  {text}
                  {note && (
                    <span
                      className={cx(
                        sub,
                        css({ gridColumn: '2', textStyle: 'caption' }),
                      )}
                    >
                      {note}
                    </span>
                  )}
                </label>
              ))}
            </Radio.Group>
          </div>
          {smart && (
            <RuleEditor
              query={draft.query}
              genres={genres}
              onChange={setQuery}
            />
          )}
          <Pick
            value='sync'
            checked={draft.sync}
            onToggle={setSync}
            className={css({
              display: 'inline-flex',
              gap: '3',
              alignSelf: 'flex-start',
            })}
          >
            スマホに同期する
          </Pick>
          <div
            className={css({
              display: 'flex',
              gap: '3',
              pt: '5',
              borderTopWidth: '1px',
              borderColor: 'line',
            })}
          >
            <button type='button' onClick={onCancel} className={button()}>
              キャンセル
            </button>
            <button
              type='submit'
              disabled={busy}
              className={button({ kind: 'primary' })}
            >
              作成
            </button>
          </div>
        </form>
        {smart && (
          <aside
            aria-labelledby='new-preview'
            className={css({
              flex: '[1 1 16rem]',
              maxW: '[22rem]',
              p: '5',
              borderWidth: '1px',
              borderColor: 'line',
              rounded: 'control',
            })}
          >
            <h2 id='new-preview' className={css({ textStyle: 'section' })}>
              条件に合う曲
            </h2>
            <output className={cx(sub, css({ textStyle: 'label' }))}>
              {picked.length} 曲
            </output>
            {preview.length === 0 ? (
              <p className={cx(sub, css({ my: '4' }))}>
                条件に合う曲はありません
              </p>
            ) : (
              <ul
                aria-label='合う曲の一部'
                className={css({
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3',
                  my: '4',
                })}
              >
                {preview.map((track) => (
                  <li
                    key={track.id}
                    className={css({
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3',
                      minW: '[0]',
                    })}
                  >
                    <Cover track={track} className={css({ w: 'thumbPc' })} />
                    <span className={css({ minW: '[0]' })}>
                      <span className={cx(ellipsis, css({ display: 'block' }))}>
                        {track.title}
                      </span>
                      <span
                        className={cx(
                          ellipsis,
                          sub,
                          css({ display: 'block', textStyle: 'caption' }),
                        )}
                      >
                        {track.artist}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className={cx(sub, css({ textStyle: 'caption' }))}>
              条件を変えると、すぐにここへ反映されます。
            </p>
          </aside>
        )}
      </div>
    </section>
  );
}
