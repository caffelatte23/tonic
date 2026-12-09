import { css } from '../../styled-system/css';

/** The look of a popup list: the song menu and the dropdowns. */
export const menuContent = css({
  minW: '[10rem]',
  maxW: '[20rem]',
  p: '1',
  bg: 'surface',
  // a popover does not inherit it: the browser gives it black
  color: 'text',
  borderWidth: '1px',
  borderColor: 'line',
  rounded: 'control',
  outline: 'none',
});
export const menuItem = css({
  display: 'flex',
  alignItems: 'center',
  h: 'controlSm',
  px: '3',
  rounded: 'control',
  cursor: 'default',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  '&[data-highlighted]': { bg: 'selected' },
});
