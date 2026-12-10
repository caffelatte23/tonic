import { themes, type ThemePreference } from '@tonic/tokens';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { css, cx } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Radio } from '../ui/radio.ts';
import { Select } from '../ui/select.ts';
import { AddFolder } from './AddFolder.tsx';
import { dateTime } from './clock.ts';
import { Confirm } from './Confirm.tsx';
import { Icon } from './icons.tsx';
import { ImportBanner } from './ImportBanner.tsx';
import { ellipsis, focusRing } from './libraryStyles.ts';
import { menuContent, menuItem } from './popup.ts';

import type {
  AudioOutputView,
  LibraryView,
  PairedDevice,
} from '../preload/bridge.ts';

// each picture is two halves: the left and right colors of what that choice looks like
const half = (background: string) => ({ background });
const themeOptions: [ThemePreference, string, ReturnType<typeof half>[]][] = [
  [
    'system',
    'Windowsの設定に合わせる',
    [half(themes.dark.bg), half(themes.mono.bg)],
  ],
  ['dark', 'ダーク', [half(themes.dark.bg), half(themes.dark.surface)]],
  ['mono', '白黒', [half(themes.mono.bg), half(themes.mono.surface)]],
];

const heading = css({ textStyle: 'section', mb: '3' });
const section = css({ mb: '8' });

function Folder({ path }: { path: string }) {
  const remove = useCallback(
    () => void window.tonic.removeFolder(path),
    [path],
  );
  return (
    <li
      className={css({
        display: 'flex',
        alignItems: 'center',
        gap: '4',
        px: '4',
        py: '2',
        '& + &': { borderTopWidth: '1px', borderColor: 'line' },
      })}
    >
      <span
        className={css({
          textStyle: 'data',
          flex: '1',
          minW: '[0]',
          overflowWrap: 'anywhere',
        })}
      >
        {path}
      </span>
      <Confirm
        trigger='外す'
        title='フォルダを外しますか？'
        description={`「${path}」の曲をライブラリから外します。曲はプレイリストからも消え、次の同期でスマホからも消えます。フォルダのファイルはそのまま残ります。`}
        action='外す'
        onConfirm={remove}
      />
    </li>
  );
}

export function Settings({
  theme,
  onTheme,
  library,
  onAdded,
}: {
  theme: ThemePreference;
  onTheme: (pref: ThemePreference | null) => void;
  library: LibraryView;
  onAdded: () => void;
}) {
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const { lastCheckedAt } = library;
  const checkFolders = useCallback(async () => {
    setChecking(true);
    setCheckFailed(false);
    try {
      await window.tonic.checkFolders();
    } catch {
      setCheckFailed(true);
    } finally {
      setChecking(false);
    }
  }, []);

  return (
    <div className={css({ overflowY: 'auto', minH: '[0]' })}>
      <div className={css({ maxW: 'settingsPc' })}>
        <h1 className={css({ textStyle: 'title', mb: '8' })}>設定</h1>
        <ImportBanner />
        <section className={section}>
          <div
            className={css({
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '4',
              mb: '3',
            })}
          >
            <h2 className={css({ textStyle: 'section' })}>音楽フォルダ</h2>
            <AddFolder onAdded={onAdded} />
          </div>
          <p className={css({ color: 'textSub', mb: '3' })}>
            指定したフォルダを監視し、曲が増えたり変わったりしたら自動で取り込みます。
          </p>
          {library.roots.length > 0 && (
            <>
              <ul
                className={css({
                  borderWidth: '1px',
                  borderColor: 'line',
                  rounded: 'control',
                })}
              >
                {library.roots.map((root) => (
                  <Folder key={root} path={root} />
                ))}
              </ul>
              <div
                className={css({
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '3',
                  mt: '3',
                })}
              >
                <output
                  className={css({ textStyle: 'caption', color: 'textSub' })}
                >
                  {lastCheckedAt === null ? (
                    'まだ音楽フォルダ全体を確かめていません。'
                  ) : (
                    <>
                      最後に確かめたのは
                      <time dateTime={new Date(lastCheckedAt).toISOString()}>
                        {dateTime.format(lastCheckedAt)}
                      </time>
                      です。
                    </>
                  )}
                  {checkFailed && ' 音楽フォルダを確かめられませんでした。'}
                </output>
                <button
                  type='button'
                  disabled={checking}
                  onClick={checkFolders}
                  className={button()}
                >
                  {checking ? '確認中…' : '今すぐ確かめる'}
                </button>
              </div>
            </>
          )}
        </section>
        <section className={section}>
          <h2 id='theme-heading' className={heading}>
            テーマ
          </h2>
          <Radio.Group
            aria-labelledby='theme-heading'
            value={theme}
            onValueChange={onTheme}
            className={css({
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: '3',
            })}
          >
            {themeOptions.map(([value, label, [left, right]]) => (
              <label
                key={value}
                className={css({
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3',
                  p: '3',
                  borderWidth: '1px',
                  borderColor: 'line',
                  rounded: 'control',
                  cursor: 'pointer',
                  _hover: { bg: 'selected' },
                  '&:has([data-checked])': { borderColor: 'accent' },
                })}
              >
                <span
                  aria-hidden='true'
                  className={css({
                    display: 'flex',
                    h: 'themePreviewPc',
                    borderWidth: '1px',
                    borderColor: 'line',
                    rounded: 'control',
                    overflow: 'hidden',
                  })}
                >
                  <span className={css({ flex: '1' })} style={left} />
                  <span className={css({ flex: '1' })} style={right} />
                </span>
                <span
                  className={css({
                    display: 'flex',
                    alignItems: 'center',
                    gap: '2',
                  })}
                >
                  <Radio.Root
                    value={value}
                    className={css({
                      display: 'inline-flex',
                      flexShrink: '0',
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
                  {label}
                </span>
              </label>
            ))}
          </Radio.Group>
        </section>
        <AudioOutput />
        <Phones />
      </div>
    </div>
  );
}

function AudioOutput() {
  const [output, setOutput] = useState<AudioOutputView>();
  useEffect(() => window.tonic.onAudioOutput(setOutput), []);
  const disconnected = output && output.selected !== output.active;
  const items = useMemo(() => {
    const available = [
      { value: 'auto', label: 'Windowsの既定のデバイス' },
      ...(output?.devices ?? []).map(({ name, description }) => ({
        value: name,
        label: description,
      })),
    ];
    if (disconnected)
      available.push({
        value: output.selected,
        label: output.description || output.selected,
      });
    return available;
  }, [disconnected, output]);
  const selectDevice = useCallback(
    (device: string | null) => {
      if (device === null || device === output?.selected) return;
      const description = output?.devices.find(
        ({ name }) => name === device,
      )?.description;
      void window.tonic.setAudioDevice(device, description);
    },
    [output],
  );

  return (
    <section className={section}>
      <h2 className={heading}>音声の出力</h2>
      <div
        id='audio-output-label'
        className={css({ textStyle: 'caption', mb: '2' })}
      >
        出力先
      </div>
      <Select.Root
        items={items}
        value={output?.selected ?? 'auto'}
        onValueChange={selectDevice}
      >
        <Select.Trigger
          aria-labelledby='audio-output-label'
          className={cx(
            button(),
            focusRing,
            css({
              w: 'full',
              maxW: 'audioOutputPc',
              justifyContent: 'space-between',
              bg: 'surface',
            }),
          )}
        >
          <span
            className={css({
              display: 'flex',
              minW: '[0]',
              whiteSpace: 'nowrap',
            })}
          >
            <Select.Value className={ellipsis} />
            {disconnected && <span>（未接続）</span>}
          </span>
          <span className={css({ display: 'flex', flexShrink: '0' })}>
            <Icon name='down' size='inline' />
          </span>
        </Select.Trigger>
        <Select.Content className={menuContent}>
          {items.map((item) => (
            <Select.Item
              key={item.value}
              value={item.value}
              className={menuItem}
            >
              <span className={ellipsis} title={item.label}>
                {item.label}
                {disconnected && item.value === output.selected && '（未接続）'}
              </span>
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
    </section>
  );
}

/** The paired phones, each with a way to unpair it; pairing itself is on 「スマホ」. */
function Phones() {
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  useEffect(() => {
    const reload = () => void window.tonic.pairedDevices().then(setDevices);
    reload();
    return window.tonic.onPaired(reload);
  }, []);

  return (
    <section className={section}>
      <h2 className={heading}>スマホ</h2>
      {devices.length === 0 && (
        <p className={css({ color: 'textSub' })}>
          ペアリングしているスマホはありません。「スマホ」の画面からペアリングできます。
        </p>
      )}
      <ul>
        {devices.map(({ name }) => (
          <li
            key={name}
            className={css({
              display: 'flex',
              alignItems: 'center',
              gap: '4',
              mb: '2',
            })}
          >
            ペアリング済み：{name}
            <Unpair name={name} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Unpair({ name }: { name: string }) {
  const unpair = useCallback(() => void window.tonic.unpair(name), [name]);
  return (
    <Confirm
      trigger='ペアリングを解除'
      title={`「${name}」とのペアリングを解除しますか？`}
      description='このスマホは、もう一度ペアリングするまで同期できません。スマホの曲と、同期する内容の選択はそのまま残ります。'
      action='解除'
      onConfirm={unpair}
    />
  );
}
