import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button, input } from '../../styled-system/recipes';
import {
  coverOf,
  invalidCover,
  maxTrackNo,
  type Cover,
  type TagEdit,
  type TrackRow,
} from '../preload/bridge.ts';
import { tagFields as fields } from '../tagLookup.ts';
import { Checkbox } from '../ui/checkbox.ts';
import { Input } from '../ui/input.ts';
import { Cover as TrackCover } from './Cover.tsx';
import { Icon } from './icons.tsx';
import { ellipsis, focusRing } from './libraryStyles.ts';
import { TagLookup } from './TagLookup.tsx';

type Field = (typeof fields)[number][0];
const oneSongOnly = new Set<Field>(['title', 'trackNo']);

function shared(tracks: TrackRow[], field: Field): string | null {
  const values = new Set(tracks.map((track) => String(track[field] ?? '')));
  return values.size === 1 ? [...values][0]! : null;
}

function toEdit(
  values: Record<Field, string>,
  initial: Record<Field, string | null>,
  cover: Cover | null | undefined,
): TagEdit {
  const edit: TagEdit = {};
  for (const [field] of fields) {
    const value = values[field];
    const before = initial[field];
    if (before === null ? !value.trim() : value === before) continue;
    if (field === 'trackNo' || field === 'discNo' || field === 'year')
      edit[field] = value.trim() ? Number(value) : null;
    else edit[field] = value;
  }
  if (cover !== undefined) edit.cover = cover;
  return edit;
}

const label = css({ textStyle: 'label', color: 'textSub' });
const stack = css({ display: 'flex', flexDirection: 'column', gap: '1' });

export function EditTags({
  albumTracks,
  ...props
}: {
  albumTracks: TrackRow[];
  tracks: TrackRow[];
  from: string;
  onDone: () => void;
}) {
  const [lookup, setLookup] = useState<TrackRow[] | null>(null);
  const openLookup = useCallback(() => setLookup(albumTracks), [albumTracks]);
  const closeLookup = useCallback(() => setLookup(null), []);
  return (
    <>
      <ManualTags
        {...props}
        visible={!lookup}
        onLookup={albumTracks.length ? openLookup : undefined}
      />
      {lookup && (
        <TagLookup tracks={lookup} onBack={closeLookup} onDone={props.onDone} />
      )}
    </>
  );
}

function ManualTags({
  tracks,
  from,
  onDone,
  onLookup,
  visible,
}: {
  tracks: TrackRow[];
  from: string;
  onDone: () => void;
  onLookup: (() => void) | undefined;
  visible: boolean;
}) {
  const many = tracks.length > 1;
  const [initial] = useState(
    () =>
      Object.fromEntries(
        fields.map(([field]) => [field, shared(tracks, field)]),
      ) as Record<Field, string | null>,
  );
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(
        fields.map(([field]) => [field, initial[field] ?? '']),
      ) as Record<Field, string>,
  );
  const [cover, setCover] = useState<TagEdit['cover']>();
  const [renumberTracks, setRenumberTracks] = useState(false);
  const [readingCover, setReadingCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<[id: string, message: string][]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    if (visible) heading.current?.focus({ preventScroll: true });
  }, [visible]);

  const cancel = useEffectEvent((event: KeyboardEvent) => {
    if (visible && event.key === 'Escape' && !event.defaultPrevented && !saving)
      onDone();
  });
  useEffect(() => {
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, []);

  const setValue = useCallback(
    (field: Field, value: string) =>
      setValues((prev) => ({ ...prev, [field]: value })),
    [],
  );
  const invalidFields = new Set(
    fields
      .filter(([field, , max]) => {
        const value = values[field].trim();
        return (
          max !== undefined &&
          values[field] !== (initial[field] ?? '') &&
          (!/^([1-9]\d*)?$/.test(value) || Number(value) > max)
        );
      })
      .map(([field]) => field),
  );
  const edit = useMemo(() => {
    const next = toEdit(values, initial, cover);
    if (renumberTracks) next.renumberTracks = true;
    return next;
  }, [values, initial, cover, renumberTracks]);

  const save = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (readingCover || saving) return;
      setSaving(true);
      setErrors([]);
      try {
        const failed = await window.tonic.editTags(
          tracks.map((track) => track.id),
          edit,
        );
        if (failed.length === 0) return onDone();
        const titles = new Map(tracks.map((track) => [track.id, track.title]));
        setErrors(
          failed.map(({ id, error }) => [
            String(id),
            `${titles.get(id)}：${error}`,
          ]),
        );
      } catch (error) {
        setErrors([['', (error as Error).message]]);
      } finally {
        setSaving(false);
      }
    },
    [edit, tracks, onDone, readingCover, saving],
  );

  return (
    <form
      hidden={!visible}
      aria-labelledby={titleId}
      onSubmit={save}
      className={css({
        overflowY: 'auto',
        overflowWrap: 'anywhere',
        minH: '[0]',
      })}
    >
      <header className={cx(stack, css({ mb: '7' }))}>
        <p className={label}>{from} / タグを編集</p>
        <h1
          id={titleId}
          ref={heading}
          tabIndex={-1}
          className={css({ textStyle: 'title', outline: 'none' })}
        >
          タグを編集
        </h1>
        <ul
          className={css({
            display: 'flex',
            flexWrap: 'wrap',
            gap: '2',
            mt: '2',
          })}
        >
          {tracks.slice(0, 3).map((track) => (
            <li
              key={track.id}
              title={track.title}
              className={cx(
                ellipsis,
                css({
                  maxW: 'tagCoverPc',
                  textStyle: 'label',
                  px: '2',
                  py: '1',
                  borderWidth: '1px',
                  borderColor: 'control',
                  rounded: 'pill',
                }),
              )}
            >
              {track.title}
            </li>
          ))}
        </ul>
        {many && (
          <p className={label}>
            {tracks.length} 曲 · タイトルは1曲ずつ直せます
          </p>
        )}
        {onLookup && (
          <button
            type='button'
            onClick={onLookup}
            disabled={saving || readingCover}
            className={cx(button(), css({ alignSelf: 'flex-start', mt: '2' }))}
          >
            MusicBrainz でアルバムを検索
          </button>
        )}
      </header>
      <div
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          columnGap: '10',
          rowGap: '6',
        })}
      >
        <CoverField
          track={tracks[0]!}
          cover={cover}
          disabled={saving || readingCover}
          onChange={setCover}
          onReading={setReadingCover}
        />
        <div
          className={css({
            flexGrow: 1,
            flexBasis: 'tagFieldsPc',
            minW: '[0]',
          })}
        >
          <div
            className={css({
              display: 'grid',
              gridTemplateColumns: '[repeat(2, minmax(0, 1fr))]',
              gap: '6',
            })}
          >
            {fields.map(([field, name, max]) => (
              <TextField
                key={field}
                field={field}
                name={name}
                value={values[field]}
                mixed={initial[field] === null}
                disabled={saving || (many && oneSongOnly.has(field))}
                invalid={invalidFields.has(field)}
                max={max}
                onChange={setValue}
              />
            ))}
          </div>
          {many && (
            <RenumberField
              checked={renumberTracks}
              saving={saving}
              overLimit={tracks.length > maxTrackNo}
              onChange={setRenumberTracks}
            />
          )}
          {errors.length > 0 && (
            <ul
              role='alert'
              className={css({
                color: 'danger',
                textStyle: 'caption',
                maxH: '[8rem]',
                overflowY: 'auto',
                mt: '4',
              })}
            >
              {errors.map(([key, error]) => (
                <li key={key}>{error}</li>
              ))}
            </ul>
          )}
          <div
            className={css({
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '2',
              mt: '6',
              py: '4',
              borderTopWidth: '1px',
              borderColor: 'line',
            })}
          >
            <button
              type='button'
              onClick={onDone}
              disabled={saving}
              className={button()}
            >
              {errors.length > 0 ? '閉じる' : 'キャンセル'}
            </button>
            <button
              type='submit'
              disabled={
                Object.keys(edit).length === 0 ||
                invalidFields.size > 0 ||
                readingCover ||
                saving
              }
              className={button({ kind: 'primary' })}
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}

function RenumberField({
  checked,
  saving,
  overLimit,
  onChange,
}: {
  checked: boolean;
  saving: boolean;
  overLimit: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const hintId = useId();
  const onCheckedChange = useCallback(
    (state: boolean | 'indeterminate') => onChange(state === true),
    [onChange],
  );
  return (
    <div className={cx(stack, css({ mt: '6' }))}>
      <label
        htmlFor={id}
        className={css({
          display: 'flex',
          alignItems: 'center',
          gap: '2',
          cursor: 'pointer',
          textStyle: 'label',
        })}
      >
        <Checkbox.Root
          id={id}
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={saving || overLimit}
          aria-describedby={overLimit ? hintId : undefined}
          className={cx(
            focusRing,
            css({
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              w: '[18px]',
              h: '[18px]',
              borderWidth: '1px',
              borderColor: 'control',
              rounded: 'thumb',
              _checked: {
                bg: 'accent',
                borderColor: 'accent',
                color: 'onAccent',
              },
              _disabled: { opacity: 0.4, cursor: 'not-allowed' },
            }),
          )}
        >
          <Checkbox.Indicator aria-hidden>
            <Icon name='check' size='inline' />
          </Checkbox.Indicator>
        </Checkbox.Root>
        トラック番号を、選んだ順に1から振り直す
      </label>
      {overLimit && (
        <p id={hintId} className={label}>
          一度に振り直せるのは{maxTrackNo}曲までです
        </p>
      )}
    </div>
  );
}

function TextField({
  field,
  name,
  value,
  mixed,
  disabled,
  invalid,
  max,
  onChange,
}: {
  field: Field;
  name: string;
  value: string;
  mixed: boolean;
  disabled: boolean;
  invalid: boolean;
  max: number | undefined;
  onChange: (field: Field, value: string) => void;
}) {
  const id = useId();
  const change = useCallback(
    (next: string) => onChange(field, next),
    [field, onChange],
  );
  return (
    <div
      className={cx(
        stack,
        field === 'title' && css({ gridColumn: '[1 / -1]' }),
      )}
    >
      <label htmlFor={id} className={label}>
        {name}
      </label>
      <Input.Root
        id={id}
        value={value}
        onValueChange={change}
        disabled={disabled}
        placeholder={mixed ? '複数の値' : undefined}
        inputMode={max === undefined ? undefined : 'numeric'}
        aria-invalid={invalid}
        className={cx(
          input(),
          css({ _disabled: { opacity: 0.4, cursor: 'not-allowed' } }),
        )}
      />
      {invalid && (
        <p className={css({ color: 'danger', textStyle: 'caption' })}>
          1〜{max} の数字を入れてください
        </p>
      )}
    </div>
  );
}

function CoverField({
  track,
  cover,
  disabled,
  onChange,
  onReading,
}: {
  track: TrackRow;
  cover: Cover | null | undefined;
  disabled: boolean;
  onChange: (cover: Cover | null | undefined) => void;
  onReading: (reading: boolean) => void;
}) {
  const [preview, setPreview] = useState<string>();
  const [refused, setRefused] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const removed = cover === null;
  const artwork = useMemo(
    () => (removed ? { ...track, cover: null } : track),
    [removed, track],
  );
  const stage = useCallback(
    async (read: () => Promise<Cover | string | null>) => {
      onReading(true);
      try {
        const next = await read();
        if (!next) return;
        if (typeof next === 'string') return setRefused(next);
        const preview = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(
            new Blob([next.data as Uint8Array<ArrayBuffer>], {
              type: next.mime,
            }),
          );
        });
        setPreview(preview);
        setRefused(undefined);
        onChange(next);
      } catch {
        setRefused(invalidCover);
      } finally {
        onReading(false);
      }
    },
    [onChange, onReading],
  );
  const pick = useCallback(() => stage(window.tonic.pickCover), [stage]);
  const dragOver = useCallback(
    (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      if (!disabled) setDragging(true);
    },
    [disabled],
  );
  const dragLeave = useCallback(() => setDragging(false), []);
  const drop = useCallback(
    (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setDragging(false);
      if (disabled) return;
      const { files } = event.dataTransfer;
      if (files.length !== 1) return setRefused(invalidCover);
      const file = files[0]!;
      return stage(async () =>
        coverOf(new Uint8Array(await file.arrayBuffer())),
      );
    },
    [disabled, stage],
  );
  const remove = useCallback(() => {
    setPreview(undefined);
    setRefused(undefined);
    onChange(null);
  }, [onChange]);
  const keep = useCallback(() => {
    setPreview(undefined);
    setRefused(undefined);
    onChange(undefined);
  }, [onChange]);

  return (
    <div
      className={css({
        display: 'grid',
        gap: '3',
        w: 'tagCoverPc',
        maxW: 'full',
      })}
    >
      <div
        data-testid='tag-cover-drop'
        onDragOver={dragOver}
        onDragLeave={dragLeave}
        onDrop={drop}
        className={css({ position: 'relative' })}
      >
        <div className={css({ pointerEvents: 'none' })}>
          {preview ? (
            <img
              src={preview}
              alt='新しいジャケット'
              className={css({
                display: 'block',
                w: 'full',
                aspectRatio: '[1]',
                objectFit: 'cover',
                rounded: 'control',
              })}
            />
          ) : (
            <TrackCover track={artwork} />
          )}
        </div>
        {dragging && !disabled && (
          <span
            className={css({
              position: 'absolute',
              inset: '[0]',
              display: 'grid',
              placeItems: 'center',
              pointerEvents: 'none',
              bg: 'surface',
              borderWidth: '2px',
              borderStyle: 'dashed',
              borderColor: 'accent',
              rounded: 'control',
              color: 'accent',
              textStyle: 'label',
            })}
          >
            画像をドロップ
          </span>
        )}
      </div>
      <div className={css({ display: 'flex', flexWrap: 'wrap', gap: '2' })}>
        <button
          type='button'
          onClick={pick}
          disabled={disabled}
          className={cx(button(), css({ flexGrow: 1 }))}
        >
          画像を選ぶ…
        </button>
        <button
          type='button'
          onClick={cover === undefined ? remove : keep}
          disabled={disabled}
          className={button({ kind: 'ghost' })}
        >
          {cover === undefined ? '削除' : '元に戻す'}
        </button>
      </div>
      {cover === null && <p className={label}>ジャケットを削除する</p>}
      {refused && (
        <p
          role='alert'
          className={css({ color: 'danger', textStyle: 'caption' })}
        >
          {refused}
        </p>
      )}
    </div>
  );
}
