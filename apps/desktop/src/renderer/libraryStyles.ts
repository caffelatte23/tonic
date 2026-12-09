import { css } from '../../styled-system/css';

export const ellipsis = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const focusRing = css({
  _focusVisible: {
    outline: '2px solid',
    outlineColor: 'focus',
    outlineOffset: '[-2px]',
  },
});
