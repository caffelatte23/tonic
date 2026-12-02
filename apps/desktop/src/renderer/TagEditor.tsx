import { useCallback, useId, useMemo, useState, type FormEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button, input } from '../../styled-system/recipes';
import {
  maxTrackNo,
  type Cover,
  type TagEdit,
  type TrackRow,
} from '../preload/bridge.ts';
import { Dialog } from '../ui/dialog.ts';
import { Input } from '../ui/input.ts';

type Text = 'title' | 'artist' | 'album' | 'trackNo';
const fields: [Text, string][] = [
  ['title', 'タイトル'],
  ['artist', 'アーティスト'],
  ['album', 'アルバム'],
  ['trackNo', '曲番号'],
];
/** Only make sense for one song: several songs never share a title or a number. */
const single = new Set<Text>(['title', 'trackNo']);

/** The value every song shares, as the input shows it, or null when they differ. */
function shared(tracks: TrackRow[], field: Text): string | null {
  const values = new Set(tracks.map((track) => String(track[field] ?? '')));
  return values.size === 1 ? [...values][0]! : null;
}

/** What to send: only the fields that differ from what the dialog opened with. */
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

/** The "タグを編集" button and its dialog, for the selected songs. */
export function EditTags({ tracks }: { tracks: TrackRow[] }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger disabled={tracks.length === 0} className={button()}>
        タグを編集
      </Dialog.Trigger>
      <Dialog.Backdrop
        className={css({ position: 'fixed', inset: '[0]', bg: 'bg/70' })}
      />
      <Dialog.Content
        className={css({
          position: 'fixed',
          inset: '[0]',
          w: '[30rem]',
          h: 'fit-content',
          maxW: '[calc(100vw - 4rem)]',
          m: 'auto',
          p: '6',
          bg: 'surface',
          color: 'text',
          borderWidth: '1px',
          borderColor: 'line',
          rounded: 'hero',
        })}
      >
        {open && <TagForm tracks={tracks} onDone={close} />}
      </Dialog.Content>
    </Dialog.Root>
  );
}

function TagForm({
  tracks,
  onDone,
}: {
  tracks: TrackRow[];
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
  /** undefined keeps each song's cover, null removes it. */
  const [cover, setCover] = useState<Cover | null>();
  const [saving, setSaving] = useState(false);
  /** [key, message] */
  const [errors, setErrors] = useState<[string, string][]>([]);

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
      onSubmit={save}
      className={css({ display: 'flex', flexDirection: 'column', gap: '4' })}
    >
      <div className={stack}>
        <Dialog.Title className={css({ textStyle: 'sheetTitle' })}>
          タグを編集
        </Dialog.Title>
        <Dialog.Description className={label}>
          {many
            ? `${tracks.length} 曲 · タイトルと曲番号は1曲ずつ直せます`
            : tracks[0]?.title}
        </Dialog.Description>
      </div>
      {fields.map(([field, name]) => (
        <TextField
          key={field}
          field={field}
          name={name}
          value={values[field]}
          mixed={initial[field] === null}
          disabled={saving || (many && single.has(field))}
          invalid={field === 'trackNo' && badTrackNo}
          onChange={setValue}
        />
      ))}
      <CoverField cover={cover} disabled={saving} onChange={setCover} />
      {errors.length > 0 && (
        <ul
          role='alert'
          className={css({
            color: 'danger',
            textStyle: 'caption',
            maxH: '[8rem]',
            overflowY: 'auto',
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
        })}
      >
        <Dialog.Close className={button({ kind: 'ghost' })}>
          {errors.length > 0 ? '閉じる' : 'キャンセル'}
        </Dialog.Close>
        <button
          type='submit'
          disabled={Object.keys(edit).length === 0 || badTrackNo || saving}
          className={button({ kind: 'primary' })}
        >
          {saving ? '保存中…' : '保存'}
        </button>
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

/** No current cover is shown: the list has none yet. The dialog shows what will be written. */
function CoverField({
  cover,
  disabled,
  onChange,
}: {
  cover: Cover | null | undefined;
  disabled: boolean;
  onChange: (cover: Cover | null | undefined) => void;
}) {
  const [preview, setPreview] = useState<string>();
  const [refused, setRefused] = useState<string>();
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
    <div className={stack}>
      <span className={label}>ジャケット</span>
      <div className={css({ display: 'flex', alignItems: 'center', gap: '3' })}>
        {preview ? (
          <img
            src={preview}
            alt='新しいジャケット'
            className={css({
              w: 'thumb',
              h: 'thumb',
              objectFit: 'cover',
              rounded: 'thumb',
            })}
          />
        ) : (
          <span className={css({ color: 'textSub' })}>
            {cover === null ? '削除する' : '変更なし'}
          </span>
        )}
        <span className={css({ flex: '1' })} />
        <button
          type='button'
          onClick={pick}
          disabled={disabled}
          className={button()}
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
      {refused && (
        <p className={css({ color: 'danger', textStyle: 'caption' })}>
          {refused}
        </p>
      )}
    </div>
  );
}
