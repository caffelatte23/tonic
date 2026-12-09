import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button, input } from '../../styled-system/recipes';
import {
  maxTrackNo,
  type Cover,
  type TagEdit,
  type TrackRow,
} from '../preload/bridge.ts';
import { Input } from '../ui/input.ts';
import { Cover as TrackCover } from './Cover.tsx';
import { ellipsis } from './libraryStyles.ts';

type Text = 'title' | 'artist' | 'album' | 'trackNo';
const fields: [Text, string][] = [
  ['title', 'タイトル'],
  ['artist', 'アーティスト'],
  ['album', 'アルバム'],
  ['trackNo', '曲番号'],
];
const oneSongOnly = new Set<Text>(['title', 'trackNo']);

function shared(tracks: TrackRow[], field: Text): string | null {
  const values = new Set(tracks.map((track) => String(track[field] ?? '')));
  return values.size === 1 ? [...values][0]! : null;
}

function toEdit(
  values: Record<Text, string>,
  initial: Record<Text, string | null>,
  cover: Cover | null | undefined,
): TagEdit {
  const edit: TagEdit = {};
  for (const [field] of fields) {
    const value = values[field];
    if (value === (initial[field] ?? '')) continue;
    if (field === 'trackNo') edit.trackNo = value.trim() ? Number(value) : null;
    else edit[field] = value;
  }
  if (cover !== undefined) edit.cover = cover;
  return edit;
}

const label = css({ textStyle: 'label', color: 'textSub' });
const stack = css({ display: 'flex', flexDirection: 'column', gap: '1' });

export function EditTags({
  tracks,
  from,
  onDone,
}: {
  tracks: TrackRow[];
  from: string;
  onDone: () => void;
}) {
  const many = tracks.length > 1;
  const [initial] = useState(
    () =>
      Object.fromEntries(
        fields.map(([field]) => [field, shared(tracks, field)]),
      ) as Record<Text, string | null>,
  );
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(
        fields.map(([field]) => [field, initial[field] ?? '']),
      ) as Record<Text, string>,
  );
  const [cover, setCover] = useState<TagEdit['cover']>();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<[id: string, message: string][]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const cancel = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !saving) onDone();
  });
  useEffect(() => {
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, []);

  const setValue = useCallback(
    (field: Text, value: string) =>
      setValues((prev) => ({ ...prev, [field]: value })),
    [],
  );
  const badTrackNo =
    !/^([1-9]\d*)?$/.test(values.trackNo.trim()) ||
    Number(values.trackNo) > maxTrackNo;
  const edit = useMemo(
    () => toEdit(values, initial, cover),
    [values, initial, cover],
  );

  const save = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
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
    [edit, tracks, onDone],
  );

  return (
    <form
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
            {tracks.length} 曲 · タイトルと曲番号は1曲ずつ直せます
          </p>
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
          disabled={saving}
          onChange={setCover}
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
            {fields.map(([field, name]) => (
              <TextField
                key={field}
                field={field}
                name={name}
                value={values[field]}
                mixed={initial[field] === null}
                disabled={saving || (many && oneSongOnly.has(field))}
                invalid={field === 'trackNo' && badTrackNo}
                onChange={setValue}
              />
            ))}
          </div>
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
              disabled={Object.keys(edit).length === 0 || badTrackNo || saving}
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

function TextField({
  field,
  name,
  value,
  mixed,
  disabled,
  invalid,
  onChange,
}: {
  field: Text;
  name: string;
  value: string;
  mixed: boolean;
  disabled: boolean;
  invalid: boolean;
  onChange: (field: Text, value: string) => void;
}) {
  const id = useId();
  const change = useCallback(
    (next: string) => onChange(field, next),
    [field, onChange],
  );
  return (
    <div className={stack}>
      <label htmlFor={id} className={label}>
        {name}
      </label>
      <Input.Root
        id={id}
        value={value}
        onValueChange={change}
        disabled={disabled}
        placeholder={mixed ? '複数の値' : undefined}
        inputMode={field === 'trackNo' ? 'numeric' : undefined}
        aria-invalid={invalid}
        className={cx(
          input(),
          css({ _disabled: { opacity: 0.4, cursor: 'not-allowed' } }),
        )}
      />
      {invalid && (
        <p className={css({ color: 'danger', textStyle: 'caption' })}>
          1〜{maxTrackNo} の数字を入れてください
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
}: {
  track: TrackRow;
  cover: Cover | null | undefined;
  disabled: boolean;
  onChange: (cover: Cover | null | undefined) => void;
}) {
  const [preview, setPreview] = useState<string>();
  const [refused, setRefused] = useState<string>();
  const removed = cover === null;
  const artwork = useMemo(
    () => (removed ? { ...track, cover: null } : track),
    [removed, track],
  );
  const pick = useCallback(async () => {
    const picked = await window.tonic.pickCover();
    if (!picked) return;
    if (typeof picked === 'string') return setRefused(picked);
    setRefused(undefined);
    const reader = new FileReader();
    reader.onload = () => setPreview(reader.result as string);
    reader.readAsDataURL(
      new Blob([picked.data as Uint8Array<ArrayBuffer>], { type: picked.mime }),
    );
    onChange(picked);
  }, [onChange]);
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
      {preview ? (
        <img
          src={preview}
          alt='新しいジャケット'
          className={css({
            w: 'full',
            aspectRatio: '[1]',
            objectFit: 'cover',
            rounded: 'control',
          })}
        />
      ) : (
        <TrackCover track={artwork} />
      )}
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
        <p className={css({ color: 'danger', textStyle: 'caption' })}>
          {refused}
        </p>
      )}
    </div>
  );
}
