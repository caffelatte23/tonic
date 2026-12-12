import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button, input } from '../../styled-system/recipes';
import {
  initialLookupChoice,
  pickedLookupEdits,
  tagFields,
  type LookupCandidate,
  type LookupKey,
  type LookupResults,
} from '../tagLookup.ts';
import { Checkbox } from '../ui/checkbox.ts';
import { Input } from '../ui/input.ts';
import { Cover } from './Cover.tsx';
import { Icon } from './icons.tsx';
import { focusRing } from './libraryStyles.ts';

import type { TrackRow } from '../preload/bridge.ts';
import type { TrackId } from '@tonic/core';

const stack = css({ display: 'grid', gap: '3', minW: '[0]' });
const caption = css({ color: 'textSub', textStyle: 'label' });
const errorText = css({ color: 'danger', overflowWrap: 'anywhere' });
const fieldLabel = new Map<LookupKey, string>([
  ...tagFields.map(([key, label]) => [key, label] as const),
  ['cover', 'ジャケット'],
]);
const actions = css({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '2',
  alignItems: 'center',
});
const details = css({
  borderTopWidth: '1px',
  borderColor: 'line',
  py: '2',
  '& summary': { cursor: 'pointer' },
});
const table = css({
  width: 'full',
  tableLayout: 'fixed',
  textAlign: 'left',
  overflowWrap: 'anywhere',
  '& :is(th, td)': { p: '2', verticalAlign: 'middle' },
});
const checkbox = cx(
  focusRing,
  css({
    display: 'inline-grid',
    placeItems: 'center',
    w: 'sliderControl',
    h: 'sliderControl',
    borderWidth: '1px',
    borderColor: 'control',
    rounded: 'thumb',
    _checked: { bg: 'accent', color: 'onAccent' },
  }),
);

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message.replace(
        /^Error invoking remote method '[^']+': Error: /,
        '',
      )
    : String(error);
}

export function TagLookup({
  tracks,
  onBack,
  onDone,
}: {
  tracks: TrackRow[];
  onBack: () => void;
  onDone: () => void;
}) {
  const first = tracks[0]!;
  const [album, setAlbum] = useState(first.album ?? '');
  const [artist, setArtist] = useState(first.albumArtist ?? first.artist ?? '');
  const [results, setResults] = useState<LookupResults | null>(null);
  const [selected, setSelected] = useState<LookupCandidate>();
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const albumId = useId();
  const artistId = useId();
  useLayoutEffect(() => heading.current?.focus(), []);
  const backOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !saving) onBack();
  });
  useEffect(() => {
    window.addEventListener('keydown', backOnEscape);
    return () => window.removeEventListener('keydown', backOnEscape);
  }, []);

  const search = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (searching || saving || !album.trim()) return;
      setSearching(true);
      setSelected(undefined);
      setResults(null);
      setError('');
      try {
        setResults(
          await window.tonic.lookupReleases(
            tracks.map(({ id }) => id),
            { album, artist },
          ),
        );
      } catch (cause) {
        setError(errorMessage(cause));
      } finally {
        setSearching(false);
      }
    },
    [album, artist, saving, searching, tracks],
  );
  const select = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const id = event.currentTarget.value;
      setSelected(results?.candidates.find((edition) => edition.id === id));
    },
    [results],
  );

  return (
    <section
      aria-labelledby={headingId}
      className={css({ overflowY: 'auto', minH: '[0]', pb: '5' })}
    >
      <div className={stack}>
        <div>
          <button
            type='button'
            onClick={onBack}
            disabled={saving}
            className={button({ kind: 'ghost' })}
          >
            タグ編集に戻る
          </button>
        </div>
        <h1
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className={css({ textStyle: 'title', outline: 'none' })}
        >
          MusicBrainz でアルバムを検索
        </h1>
        <p>
          {first.album} ・ {tracks.length} 曲
        </p>
        <form
          onSubmit={search}
          className={stack}
          aria-label='MusicBrainz の検索語'
        >
          <p className={caption}>
            以下の検索語を MusicBrainz
            に送信します。版を選ぶと、ジャケットの取得にその版の ID を Cover Art
            Archive に送信します。
          </p>
          <div className={actions}>
            <label htmlFor={albumId} className={stack}>
              アルバム名
              <Input.Root
                id={albumId}
                className={input()}
                value={album}
                onValueChange={setAlbum}
                maxLength={300}
                disabled={searching || saving}
              />
            </label>
            <label htmlFor={artistId} className={stack}>
              アルバムアーティスト
              <Input.Root
                id={artistId}
                className={input()}
                value={artist}
                onValueChange={setArtist}
                maxLength={300}
                disabled={searching || saving}
              />
            </label>
            <button
              type='submit'
              className={cx(
                button({ kind: 'primary' }),
                css({ alignSelf: 'flex-end' }),
              )}
              disabled={!album.trim() || searching || saving}
            >
              検索
            </button>
          </div>
        </form>
        {searching && <output>候補を取得して照合しています…</output>}
        {error && (
          <p role='alert' className={errorText}>
            {error}
          </p>
        )}
        {results?.candidates.length === 0 && (
          <output>
            候補が見つかりませんでした。検索語を変えて、もう一度検索してください。
          </output>
        )}
        {results && results.candidates.length > 0 && (
          <section aria-label='版の候補' className={stack}>
            <h2 className={css({ textStyle: 'section' })}>版の候補</h2>
            {results.unavailable > 0 && (
              <output>
                {results.unavailable}{' '}
                件の詳細を取得できませんでした。もう一度検索できます。
              </output>
            )}
            <ul className={stack}>
              {results.candidates.map((edition) => (
                <li key={edition.id}>
                  <button
                    type='button'
                    value={edition.id}
                    aria-label={`${edition.title} ${edition.artist} ${edition.date} ${edition.country} ${edition.disambiguation} ${edition.media.map(({ count, format }) => `${format} ${count}曲`).join(' / ')}`}
                    aria-pressed={selected?.id === edition.id}
                    disabled={saving}
                    onClick={select}
                    className={cx(
                      button(),
                      css({
                        h: 'auto',
                        w: 'full',
                        py: '2',
                        justifyContent: 'flex-start',
                        whiteSpace: 'normal',
                        textAlign: 'left',
                        '&[aria-pressed=true]': { bg: 'selected' },
                      }),
                    )}
                  >
                    <span className={css({ display: 'grid', gap: '1' })}>
                      <strong>
                        {edition.title} ・ {edition.artist}
                      </strong>
                      <span className={caption}>
                        {[
                          edition.date,
                          edition.country,
                          edition.disambiguation,
                          edition.media
                            .map(
                              ({ count, format }) =>
                                `${format ? `${format} ` : ''}${count}曲`,
                            )
                            .join(' / '),
                          `${edition.songs.filter(({ changes }) => changes !== null).length}/${edition.songs.length} 曲対応`,
                        ]
                          .filter(Boolean)
                          .join(' ・ ')}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {selected && (
          <ReleaseReview
            key={selected.id}
            candidate={selected}
            tracks={tracks}
            saving={saving}
            onSaving={setSaving}
            onDone={onDone}
          />
        )}
      </div>
    </section>
  );
}

function ReleaseReview({
  candidate,
  tracks,
  saving,
  onSaving,
  onDone,
}: {
  candidate: LookupCandidate;
  tracks: TrackRow[];
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onDone: () => void;
}) {
  const [choice, setChoice] = useState(() =>
    initialLookupChoice(candidate.songs),
  );
  const [saved, setSaved] = useState<ReadonlySet<TrackId>>(() => new Set());
  const [preview, setPreview] = useState<
    { url: string } | { message: string }
  >();
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const title = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useLayoutEffect(() => title.current?.focus(), []);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    void window.tonic
      .previewReleaseCover(candidate.id)
      .then((cover) => {
        if (!active) return;
        if (!cover)
          return setPreview({ message: 'ジャケットが見つかりませんでした。' });
        url = URL.createObjectURL(
          new Blob([new Uint8Array(cover.data)], { type: cover.mime }),
        );
        setPreview({ url });
      })
      .catch((error: unknown) => {
        if (active) setPreview({ message: errorMessage(error) });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [candidate.id]);

  const edits = pickedLookupEdits(
    candidate.songs.filter(({ id }) => !saved.has(id)),
    choice,
    previewLoaded,
  );
  const choose = useCallback(
    (id: TrackId, field: LookupKey, checked: boolean) => {
      setChoice((previous) => {
        const next = new Map(previous);
        const picked = new Set(previous.get(id));
        if (checked) picked.add(field);
        else picked.delete(field);
        next.set(id, picked);
        return next;
      });
    },
    [],
  );
  const showCover = useCallback(() => setPreviewLoaded(true), []);
  const rejectCover = useCallback(() => {
    setPreviewLoaded(false);
    setPreview({ message: 'ジャケットを表示できませんでした。' });
  }, []);

  const save = useCallback(async () => {
    if (saving || !edits.length) return;
    onSaving(true);
    setErrors([]);
    try {
      const failed = await window.tonic.saveLookupTags(candidate.id, edits);
      if (!failed.length) return onDone();
      const failedIds = new Set(failed.map(({ id }) => id));
      setSaved(
        (before) =>
          new Set([
            ...before,
            ...edits.filter(({ id }) => !failedIds.has(id)).map(({ id }) => id),
          ]),
      );
      setErrors(
        failed.map(
          ({ id, error }) =>
            `${candidate.songs.find((song) => song.id === id)?.title ?? id}：${error}`,
        ),
      );
    } catch (error) {
      setErrors([errorMessage(error)]);
    } finally {
      onSaving(false);
    }
  }, [candidate, edits, onDone, onSaving, saving]);

  const coverUrl = preview && 'url' in preview ? preview.url : undefined;
  const trackById = new Map(tracks.map((track) => [track.id, track]));
  return (
    <section aria-labelledby={headingId} className={stack}>
      <h2
        id={headingId}
        ref={title}
        tabIndex={-1}
        className={css({ textStyle: 'section', outline: 'none' })}
      >
        曲ごとに反映する項目を選ぶ
      </h2>
      <p className={caption}>
        空欄の項目を選択済みにしています。ジャケットは画像を確認してから選んでください。
      </p>
      {coverUrl ? (
        <figure>
          <img
            src={coverUrl}
            alt='候補のジャケット'
            className={css({
              maxW: 'tagCoverPc',
              maxH: 'tagCoverPc',
              rounded: 'control',
            })}
            onLoad={showCover}
            onError={rejectCover}
          />
          <figcaption className={caption}>Cover Art Archive の表紙</figcaption>
        </figure>
      ) : (
        <output className={caption}>
          {preview && 'message' in preview
            ? preview.message
            : 'ジャケットを取得しています…'}
        </output>
      )}
      <div>
        {candidate.songs.map(({ id, title, changes, hasCover }, index) => {
          const currentCover = trackById.get(id);
          const rows =
            changes && previewLoaded
              ? [
                  ...changes,
                  {
                    field: 'cover' as const,
                    current: hasCover ? 'あり' : null,
                    proposed: '候補のジャケット',
                  },
                ]
              : changes;
          const picked = choice.get(id);
          return (
            <details key={id} className={details} open={index === 0}>
              <summary>
                {title} ・{' '}
                {saved.has(id)
                  ? '保存済み'
                  : rows
                    ? `${picked?.size ?? 0} 項目を選択`
                    : '対応する曲を特定できませんでした'}
              </summary>
              {rows && rows.length > 0 && !saved.has(id) && (
                <table aria-label={`${title}の変更候補`} className={table}>
                  <thead>
                    <tr>
                      <th>項目</th>
                      <th>現在</th>
                      <th>候補</th>
                      <th>採用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ field, current, proposed }) => (
                      <tr key={field}>
                        <th scope='row'>{fieldLabel.get(field)}</th>
                        <td>
                          {field === 'cover' && currentCover?.cover ? (
                            <Cover
                              track={currentCover}
                              className={css({ w: 'thumbPc' })}
                            />
                          ) : (
                            (current ?? '空欄')
                          )}
                        </td>
                        <td>{proposed}</td>
                        <td>
                          <PickField
                            id={id}
                            field={field}
                            title={title}
                            checked={picked?.has(field) ?? false}
                            onChoose={choose}
                            disabled={saving}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {rows?.length === 0 && (
                <p className={caption}>変更候補はありません。</p>
              )}
            </details>
          );
        })}
      </div>
      {errors.length > 0 && (
        <p role='alert' className={errorText}>
          {errors.join(' / ')}
        </p>
      )}
      <div className={actions}>
        <button
          type='button'
          className={button({ kind: 'primary' })}
          onClick={save}
          disabled={saving || !edits.length}
        >
          {saving ? '保存中…' : `${edits.length} 曲に選んだ項目を保存`}
        </button>
      </div>
    </section>
  );
}

function PickField({
  id,
  field,
  title,
  checked,
  onChoose,
  disabled,
}: {
  id: TrackId;
  field: LookupKey;
  title: string;
  checked: boolean;
  onChoose: (id: TrackId, field: LookupKey, checked: boolean) => void;
  disabled: boolean;
}) {
  const change = useCallback(
    (next: boolean | 'indeterminate') => onChoose(id, field, next === true),
    [id, field, onChoose],
  );
  return (
    <Checkbox.Root
      aria-label={`${title}の${fieldLabel.get(field)}を採用`}
      checked={checked}
      onCheckedChange={change}
      disabled={disabled}
      className={checkbox}
    >
      <Checkbox.Indicator aria-hidden>
        <Icon name='check' size='inline' />
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}
