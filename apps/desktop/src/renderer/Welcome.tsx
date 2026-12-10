import { useCallback, useState, type MouseEvent } from 'react';

import { css, cx } from '../../styled-system/css';
import { button, iconButton } from '../../styled-system/recipes';
import { Dialog } from '../ui/dialog.ts';
import { AddFolder } from './AddFolder.tsx';
import { Icon } from './icons.tsx';
import { ImportBanner } from './ImportBanner.tsx';
import { Pairing } from './Pairing.tsx';

const heading = css({ textStyle: 'sheetTitle', mb: '3' });
const note = css({ textStyle: 'body', color: 'textSub' });

export function Welcome({
  paired,
  hasFolders,
  onImported,
}: {
  paired: boolean;
  hasFolders: boolean;
  onImported: (completed: boolean) => Promise<void>;
}) {
  const [folders, setFolders] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const pick = useCallback((path: string) => {
    setFolders((current) =>
      current.includes(path) ? current : [...current, path],
    );
  }, []);
  const remove = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const { value } = event.currentTarget;
    setFolders((current) => current.filter((path) => path !== value));
    setErrors([]);
  }, []);

  const start = useCallback(async () => {
    setErrors([]);
    setImporting(true);
    try {
      const results = await Promise.all(
        folders.map(async (path) => ({
          path,
          error: await window.tonic
            .addFolder(path)
            .catch(() => `${path} を取り込めませんでした。`),
        })),
      );
      const failed = results.filter(({ error }) => error !== null);
      if (failed.length > 0) {
        setFolders(failed.map(({ path }) => path));
        setErrors(failed.flatMap(({ error }) => error ?? []));
      }
      await onImported(failed.length === 0);
    } finally {
      setImporting(false);
    }
  }, [folders, onImported]);
  const openLibrary = useCallback(() => onImported(true), [onImported]);

  return (
    <main
      className={css({
        h: '[100dvh]',
        overflowY: 'auto',
        scrollbarGutter: 'stable both-edges',
        px: '6',
        pt: '[clamp(token(spacing.6), calc(100dvh - token(sizes.welcomeFlowPc)), token(sizes.welcomeTopPc))]',
        pb: '4',
      })}
    >
      <div className={css({ maxW: 'welcomePc', mx: 'auto' })}>
        <h1 className={css({ textStyle: 'display', mb: '4' })}>
          Tonic へようこそ
        </h1>
        <p className={css({ textStyle: 'bodyLg', color: 'textSub', mb: '9' })}>
          PCの音楽を整えて、スマホへ持ち出すためのアプリです。はじめに、音楽が入っているフォルダを選んでください。
        </p>

        <ImportBanner showPlaybackNote={false} />
        <fieldset disabled={importing} className={css({ minW: '[0]' })}>
          <section className={css({ mb: '7' })}>
            <h2 className={heading}>音楽フォルダを選ぶ</h2>
            {folders.length > 0 && (
              <ul className={css({ display: 'grid', gap: '2', mb: '3' })}>
                {folders.map((path) => (
                  <li
                    key={path}
                    className={css({
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3',
                      minH: 'welcomeFolderPc',
                      pl: '4',
                      pr: '2',
                      borderWidth: '1px',
                      borderColor: 'line',
                      rounded: 'hero',
                    })}
                  >
                    <Icon
                      name='folder'
                      size='inline'
                      className={css({ color: 'textSub', flexShrink: 0 })}
                    />
                    <span
                      title={path}
                      className={css({
                        flex: '1',
                        minW: '[0]',
                        truncate: true,
                        textStyle: 'data',
                      })}
                    >
                      {path}
                    </span>
                    <button
                      type='button'
                      onClick={remove}
                      value={path}
                      aria-label={`${path} を選択から外す`}
                      className={iconButton()}
                    >
                      <Icon name='close' size='inline' />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <AddFolder onPicked={pick} />
            <p className={cx(note, css({ mt: '2' }))}>
              選んだフォルダは監視され、曲が増えると自動で取り込みます。あとから設定で変えられます。
            </p>
          </section>

          <section>
            <h2 className={heading}>スマホをつなぐ</h2>
            <p className={cx(note, css({ mb: '3' }))}>
              スマホにもTonicを入れると、選んだ曲を持ち出せます。取り込みが終わってから、サイドバーの「スマホ」でつなぐこともできます。
            </p>
            <WelcomePairing paired={paired} />
          </section>

          {errors.length > 0 && (
            <div
              role='alert'
              className={css({
                color: 'danger',
                mt: '4',
                overflowWrap: 'anywhere',
              })}
            >
              {errors.map((error) => (
                <p key={error}>{error}</p>
              ))}
            </div>
          )}
          <div
            className={css({
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              gap: '2',
              borderTopWidth: '1px',
              borderColor: 'line',
              mt: '9',
              pt: '6',
            })}
          >
            {hasFolders && !importing && (
              <button type='button' onClick={openLibrary} className={button()}>
                ライブラリを開く
              </button>
            )}
            <button
              type='button'
              onClick={start}
              disabled={folders.length === 0}
              className={cx(
                button({ kind: 'primary' }),
                css({ h: 'welcomeActionPc', px: '5' }),
              )}
            >
              {importing ? '取り込み中…' : '取り込みを始める'}
            </button>
          </div>
        </fieldset>
      </div>
    </main>
  );
}

function WelcomePairing({ paired }: { paired: boolean }) {
  if (paired) return <output>ペアリング済み</output>;
  return (
    <Dialog.Root>
      <Dialog.Trigger className={button()}>いまつなぐ</Dialog.Trigger>
      <Dialog.Backdrop
        className={css({ position: 'fixed', inset: '[0]', bg: 'bg/70' })}
      />
      <Dialog.Content
        aria-label='スマホをつなぐ'
        className={css({
          position: 'fixed',
          inset: '6',
          w: 'welcomePc',
          maxW: '[calc(100% - token(spacing.6) * 2)]',
          maxH: '[calc(100% - token(spacing.6) * 2)]',
          h: 'fit-content',
          m: 'auto',
          p: '4',
          overflowY: 'auto',
          bg: 'bg',
          borderWidth: '1px',
          borderColor: 'line',
          rounded: 'hero',
        })}
      >
        <Pairing />
        <div
          className={css({
            display: 'flex',
            justifyContent: 'flex-end',
            mt: '3',
          })}
        >
          <Dialog.Close className={button()}>あとで</Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Root>
  );
}
