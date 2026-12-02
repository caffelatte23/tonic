import {
  createElement,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
  type UIEvent,
} from 'react';

import { css, cx } from '../../styled-system/css';

// rows drawn above and below the visible ones, so a fast wheel flick does not show blank space first
const overscan = 8;
const spacers = { tbody: 'tr', ul: 'li' } as const;

/**
 * Renders only the rows in view, for lists of thousands. `as` is the scrolling element itself (a <tbody>
 * or a <ul>), so the rows stay its direct children.
 * Every row must be exactly `rowHeight` px tall. Remount it (change its `key`) to start again from the top.
 */
export function WindowedList<T>({
  as,
  items,
  rowHeight,
  row,
  label,
  className,
}: {
  as: 'tbody' | 'ul';
  items: readonly T[];
  rowHeight: number;
  /** One row; give it its own React key. */
  row: (item: T, index: number) => ReactNode;
  label?: string;
  className?: string;
}) {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [first, setFirst] = useState(0);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    if (!box) return;
    const observer = new ResizeObserver(() => setHeight(box.clientHeight));
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);

  // keeps the first visible row in state, so a scroll inside one row does not re-render
  const onScroll = useCallback(
    (event: UIEvent<HTMLElement>) =>
      setFirst(Math.floor(event.currentTarget.scrollTop / rowHeight)),
    [rowHeight],
  );

  const start = Math.max(0, Math.min(first, items.length) - overscan);
  const end = Math.min(
    items.length,
    first + Math.ceil(height / rowHeight) + 1 + overscan,
  );
  // the rows not drawn, as one empty row above and one below; padding would not do, since it sets a
  // floor on the scroller's own height
  const spacer = (key: string, rows: number) =>
    rows > 0 &&
    createElement(spacers[as], {
      key,
      'aria-hidden': true,
      style: { height: rows * rowHeight },
      className: css({ display: 'block' }),
    });

  return createElement(
    as,
    {
      ref: setBox,
      'aria-label': label,
      onScroll,
      className: cx(
        css({ display: 'block', overflowY: 'auto', minH: '[0]' }),
        className,
      ),
    },
    spacer('before', start),
    items.slice(start, end).map((item, i) => row(item, start + i)),
    spacer('after', items.length - end),
  );
}
