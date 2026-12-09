import {
  clock,
  collator,
  evaluate,
  newSmartQuery,
  playTime,
  type SmartField,
  type SmartQuery,
  type SmartRule,
  type TrackId,
} from '@tonic/core';
import { sizes } from '@tonic/tokens';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';
import { button, input } from '../../styled-system/recipes';
import { Input } from '../ui/input.ts';
import { Popover } from '../ui/popover.ts';
import { Select } from '../ui/select.ts';
import { Icon } from './icons.tsx';
import { PlaylistHeader } from './Playlist.tsx';
import { menuContent, menuItem } from './popup.ts';
import {
  fieldLabels,
  matchLabels,
  opLabels,
  sentence,
  sortChoice,
  sortChoices,
  withField,
  withNumber,
  withoutRule,
  withRule,
  withSort,
  type SortChoice,
} from './smartSentence.ts';
import { WindowedList } from './WindowedList.tsx';

import type { PlaylistRow, TrackRow } from '../preload/bridge.ts';

const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});
const sub = css({ color: 'textSub' });
const trigger = cx(
  button(),
  css({
    gap: '2',
    fontWeight: 'regular',
    '& > [aria-hidden]': { color: 'textSub' },
  }),
);

type Entry = { id: TrackId; index: number };

/**
 * A smart playlist: its name, the rule editor, and the songs the rule picks from the library. An edit shows
 * at once and is saved after a short pause; new plays reload the library, which picks again.
 */
export function SmartPlaylist({
  playlist,
  tracks,
  renaming,
  onDeleted,
}: {
  playlist: PlaylistRow & { smart: true };
  tracks: TrackRow[];
  renaming: boolean;
  onDeleted: () => void;
}) {
  const { id } = playlist;
  // read once on purpose: this screen, keyed by playlist, is the only writer of the rule
  // oxlint-disable-next-line react-doctor/no-derived-useState -- see above
  const [query, setQuery] = useState(playlist.rule);
  const pending = useRef<SmartQuery | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (pending.current) void window.tonic.setSmartQuery(id, pending.current);
    pending.current = null;
  }, [id]);
  // leaving the screen during the pause still saves
  useEffect(() => flush, [flush]);
  const change = useCallback(
    (next: SmartQuery) => {
      setQuery(next);
      pending.current = next;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 300);
    },
    [flush],
  );

  const trackIds = useMemo(
    // the time of the last reload or edit is 'now': nothing else changes what the rule picks
    // oxlint-disable-next-line react/purity -- see above
    () => (query ? evaluate(tracks, query, Date.now()) : []),
    [tracks, query],
  );
  const genres = useMemo(
    () =>
      [
        ...new Set(tracks.flatMap((t) => (t.genre === null ? [] : [t.genre]))),
      ].toSorted(collator.compare),
    [tracks],
  );
  const byId = useMemo(
    () => new Map(tracks.map((track) => [track.id, track])),
    [tracks],
  );
  const entries = useMemo(
    () => trackIds.map((trackId, index): Entry => ({ id: trackId, index })),
    [trackIds],
  );
  const ordered = useMemo(
    () => trackIds.flatMap((t) => byId.get(t) ?? []),
    [trackIds, byId],
  );
  const durationMs = useMemo(
    () => ordered.reduce((sum, track) => sum + track.durationMs, 0),
    [ordered],
  );
  const [playing, setPlaying] = useState<TrackId | null>(null);
  useEffect(
    () => window.tonic.onPlayer((player) => setPlaying(player.trackId)),
    [],
  );

  const play = useCallback(
    (index: number) => void window.tonic.play(trackIds, index),
    [trackIds],
  );
  const playFromTop = useCallback(() => play(0), [play]);
  const playRow = useCallback(
    (event: MouseEvent<HTMLElement>) =>
      play(Number(event.currentTarget.dataset.index)),
    [play],
  );
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.target === event.currentTarget && event.key === 'Enter')
        play(Number(event.currentTarget.dataset.index));
    },
    [play],
  );

  const row = useCallback(
    ({ id: trackId, index }: Entry) => {
      const track = byId.get(trackId)!;
      return (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the row is the keyboard target: Enter plays
        <li
          key={trackId}
          data-index={index}
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- see above
          tabIndex={0}
          aria-label={track.title}
          aria-keyshortcuts='Enter'
          aria-current={trackId === playing ? 'true' : undefined}
          onDoubleClick={playRow}
          onKeyDown={onKeyDown}
          className={css({
            display: 'grid',
            gridTemplateColumns:
              '[2.5rem minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 4rem]',
            alignItems: 'center',
            gap: '4',
            h: 'rowPc',
            px: '3',
            borderBottomWidth: '1px',
            borderColor: 'line',
            cursor: 'default',
            userSelect: 'none',
            _hover: { bg: 'surface' },
            '&[aria-current=true]': { color: 'mark' },
          })}
        >
          <span className={css({ textStyle: 'data', color: 'textSub' })}>
            {index + 1}
          </span>
          <span className={ellipsis}>{track.title}</span>
          <span className={cx(ellipsis, sub)}>{track.artist}</span>
          <span className={cx(ellipsis, sub)}>{track.album}</span>
          <span className={css({ textStyle: 'data', color: 'textSub' })}>
            {clock(track.durationMs)}
          </span>
        </li>
      );
    },
    [byId, onKeyDown, playRow, playing],
  );

  return (
    <section
      className={css({
        flex: '1',
        minH: '[0]',
        display: 'flex',
        flexDirection: 'column',
      })}
    >
      <PlaylistHeader
        playlist={playlist}
        tracks={ordered}
        renaming={renaming}
        onPlay={playFromTop}
        onDeleted={onDeleted}
      />
      {query === null && (
        <p role='alert' className={css({ color: 'danger', mb: '2' })}>
          条件を読めませんでした。新しい条件を決めると曲が並びます
        </p>
      )}
      <RuleEditor
        query={query ?? newSmartQuery}
        genres={genres}
        onChange={change}
      />
      <output className={cx(sub, css({ textStyle: 'label', my: '4' }))}>
        {trackIds.length} 曲 · {playTime(durationMs)}
      </output>
      {trackIds.length === 0 ? (
        query && <p className={sub}>条件に合う曲はありません</p>
      ) : (
        <WindowedList
          as='ul'
          items={entries}
          rowHeight={sizes.rowPc}
          row={row}
          label={playlist.name}
        />
      )}
    </section>
  );
}

const chip = cx(
  button(),
  css({
    h: 'controlSm',
    px: '3',
    bg: 'surface',
    fontWeight: 'regular',
    _hover: { bg: 'selected' },
  }),
);
const panel = cx(
  menuContent,
  css({
    maxW: '[28rem]',
    p: '3',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '2',
  }),
);

/** The rule as one sentence; each value in it is a chip that changes in place. */
function RuleEditor({
  query,
  genres,
  onChange,
}: {
  query: SmartQuery;
  genres: string[];
  onChange: (query: SmartQuery) => void;
}) {
  const setRule = useCallback(
    (index: number, rule: SmartRule) => onChange(withRule(query, index, rule)),
    [onChange, query],
  );
  const removeRule = useCallback(
    (event: MouseEvent<HTMLButtonElement>) =>
      onChange(withoutRule(query, Number(event.currentTarget.value))),
    [onChange, query],
  );
  const addRule = useCallback(
    () =>
      onChange({ ...query, rules: [...query.rules, newSmartQuery.rules[0]!] }),
    [onChange, query],
  );
  const setMatch = useCallback(
    (match: SmartQuery['match']) => onChange({ ...query, match }),
    [onChange, query],
  );
  const setSort = useCallback(
    (choice: SortChoice) => onChange(withSort(query, choice)),
    [onChange, query],
  );
  const setLimit = useCallback(
    (limit: number | null) => onChange({ ...query, limit }),
    [onChange, query],
  );

  const parts = sentence(query);
  return (
    <section aria-labelledby='smart-rule'>
      <h2 id='smart-rule' className={css({ textStyle: 'section', mb: '3' })}>
        スマートプレイリストの条件
      </h2>
      <fieldset
        aria-label='条件'
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '2',
          p: '3',
          borderWidth: '1px',
          borderColor: 'line',
          rounded: 'control',
        })}
      >
        {parts.map((part, i) => {
          const { key, slot } = part;
          if (!slot) return <span key={key}>{part.text}</span>;
          switch (slot.kind) {
            case 'match':
              return (
                <Choice
                  key={key}
                  label='条件の合わせ方'
                  value={query.match}
                  options={matchOptions}
                  onChange={setMatch}
                  text={part.text}
                />
              );
            case 'sort':
              return (
                <Choice
                  key={key}
                  label='並び順'
                  value={sortChoice(query.sort)}
                  options={sortChoices}
                  onChange={setSort}
                  text={part.text}
                />
              );
            case 'limit':
              return (
                <Popover.Root key={key}>
                  <Popover.Trigger
                    aria-label={`件数の上限 ${part.text}`}
                    className={chip}
                  >
                    {part.text}
                  </Popover.Trigger>
                  <Popover.Content className={panel}>
                    <Popover.Title className={sub}>件数の上限</Popover.Title>
                    <NumberField
                      label='件数の上限'
                      value={query.limit}
                      min={1}
                      onChange={setLimit}
                    />
                    <span>曲（空欄で上限なし）</span>
                  </Popover.Content>
                </Popover.Root>
              );
            case 'rule':
              return (
                <Popover.Root key={key}>
                  <Popover.Trigger
                    aria-label={`条件 ${slot.index + 1} ${parts[i - 1]!.text}${part.text}`}
                    className={chip}
                  >
                    {part.text}
                  </Popover.Trigger>
                  <Popover.Content className={panel}>
                    <Popover.Title className={css({ srOnly: true })}>
                      条件 {slot.index + 1}
                    </Popover.Title>
                    <RuleRow
                      rule={query.rules[slot.index]!}
                      index={slot.index}
                      genres={genres}
                      onChange={setRule}
                    />
                    {/* closes first: the next rule takes this chip's place */}
                    <Popover.Close
                      value={slot.index}
                      aria-label={`条件 ${slot.index + 1} を外す`}
                      onClick={removeRule}
                      className={button({ kind: 'ghost' })}
                    >
                      <Icon name='close' size='inline' /> 外す
                    </Popover.Close>
                  </Popover.Content>
                </Popover.Root>
              );
          }
        })}
        <button
          type='button'
          onClick={addRule}
          className={cx(button({ kind: 'ghost' }), css({ ml: 'auto' }))}
        >
          <Icon name='add' size='inline' /> 条件を追加
        </button>
      </fieldset>
    </section>
  );
}

type Options<T extends string> = readonly (readonly [T, string])[];
const matchOptions: Options<SmartQuery['match']> = [
  ['all', `${matchLabels.all}（すべてに合う）`],
  ['any', `${matchLabels.any}（どれかに合う）`],
];
const fieldOptions = Object.entries(
  fieldLabels,
) as unknown as Options<SmartField>;

function RuleRow({
  rule,
  index,
  genres,
  onChange,
}: {
  rule: SmartRule;
  index: number;
  genres: string[];
  onChange: (index: number, rule: SmartRule) => void;
}) {
  const n = index + 1;
  const setField = useCallback(
    (field: SmartField) => onChange(index, withField(rule, field, genres)),
    [genres, index, onChange, rule],
  );
  const setOp = useCallback(
    (op: string) => onChange(index, { ...rule, op } as SmartRule),
    [index, onChange, rule],
  );
  const setNumber = useCallback(
    (value: number | null) => {
      if (value !== null) onChange(index, withNumber(rule, value));
    },
    [index, onChange, rule],
  );
  const setGenre = useCallback(
    (value: string) => onChange(index, { ...rule, value } as SmartRule),
    [index, onChange, rule],
  );
  // the comparisons read with the value left out: "以上", "以内でない", "以外"
  const ops = useMemo(
    () =>
      Object.entries(opLabels[rule.field]).map(
        ([op, text]) =>
          [op, (text as (v: string) => string)('').trim() || 'である'] as const,
      ),
    [rule.field],
  );
  // a genre no song has any more still shows as chosen
  const missing =
    rule.field === 'genre' && rule.value !== '' && !genres.includes(rule.value);
  const genreOptions = useMemo(
    () =>
      (missing ? [(rule as { value: string }).value, ...genres] : genres).map(
        (genre) => [genre, genre] as const,
      ),
    [genres, missing, rule],
  );

  return (
    <>
      <Choice
        label={`条件 ${n} の項目`}
        value={rule.field}
        options={fieldOptions}
        onChange={setField}
      />
      {rule.field === 'genre' ? (
        <Choice
          label={`条件 ${n} のジャンル`}
          value={rule.value}
          options={genreOptions}
          onChange={setGenre}
        />
      ) : (
        <NumberField
          label={`条件 ${n} の${rule.field === 'playCount' ? '回数' : '日数'}`}
          value={rule.field === 'playCount' ? rule.value : rule.days}
          min={rule.field === 'playCount' ? 0 : 1}
          onChange={setNumber}
        />
      )}
      <Choice
        label={`条件 ${n} の比べ方`}
        value={rule.op}
        options={ops}
        onChange={setOp}
      />
    </>
  );
}

/** A dropdown of `options`, each a value and its label. Given `text`, a chip in the sentence that shows it. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  text,
}: {
  label: string;
  value: T;
  options: Options<T>;
  onChange: (value: T) => void;
  text?: string;
}) {
  const items = useMemo(
    () => options.map(([key, text]) => ({ value: key, label: text })),
    [options],
  );
  const onValueChange = useCallback(
    (next: T | null) => {
      if (next !== null) onChange(next);
    },
    [onChange],
  );
  return (
    <Select.Root items={items} value={value} onValueChange={onValueChange}>
      {text === undefined ? (
        <Select.Trigger aria-label={label} className={trigger}>
          <Select.Value />
          <span aria-hidden>▾</span>
        </Select.Trigger>
      ) : (
        <Select.Trigger aria-label={`${label} ${text}`} className={chip}>
          {text}
        </Select.Trigger>
      )}
      <Select.Content className={menuContent}>
        {items.map((item) => (
          <Select.Item key={item.value} value={item.value} className={menuItem}>
            {item.label}
          </Select.Item>
        ))}
      </Select.Content>
    </Select.Root>
  );
}

/**
 * A whole number of at least `min`. While focused it shows what is typed and reports each valid value;
 * otherwise the value it was given. Full-width digits count. With `min` 1, empty means none (null).
 */
function NumberField({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number | null;
  min: number;
  onChange: (value: number | null) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const onValueChange = useCallback(
    (text: string) => {
      setTyped(text);
      const digits = text.normalize('NFKC').trim();
      if (digits === '') return onChange(null);
      const n = Number(digits);
      if (/^\d+$/.test(digits) && Number.isSafeInteger(n) && n >= min)
        onChange(n);
    },
    [min, onChange],
  );
  const onBlur = useCallback(() => setTyped(null), []);
  return (
    <Input.Root
      aria-label={label}
      inputMode='numeric'
      placeholder='なし'
      value={typed ?? (value === null ? '' : String(value))}
      onValueChange={onValueChange}
      onBlur={onBlur}
      className={cx(input(), css({ w: '[5rem]', textAlign: 'right' }))}
    />
  );
}
