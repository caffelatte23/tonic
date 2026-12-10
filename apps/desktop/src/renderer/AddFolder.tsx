import { useCallback, useState } from 'react';

import { css } from '../../styled-system/css';
import { button } from '../../styled-system/recipes';
import { Icon } from './icons.tsx';

type Props = { onAdded: () => void } | { onPicked: (path: string) => void };

export function AddFolder(props: Props) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = 'onPicked' in props ? props.onPicked : undefined;
  const added = 'onAdded' in props ? props.onAdded : undefined;
  const addFolder = useCallback(async () => {
    setAdding(true);
    setError(null);
    try {
      if (pick) {
        const path = await window.tonic.pickFolder();
        if (path) pick(path);
      } else {
        setError(await window.tonic.addFolder());
        added?.();
      }
    } catch {
      setError('音楽フォルダを開けませんでした。');
    } finally {
      setAdding(false);
    }
  }, [pick, added]);

  return (
    <div>
      <button
        type='button'
        disabled={adding}
        onClick={addFolder}
        className={button()}
      >
        {pick && <Icon name='add' size='inline' />}
        {adding ? '読み込み中…' : 'フォルダを追加'}
      </button>
      {error && (
        <p role='alert' className={css({ color: 'danger', mt: '2' })}>
          {error}
        </p>
      )}
    </div>
  );
}
