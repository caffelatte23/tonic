import { defineConfig, defineRecipe } from '@pandacss/dev';
import {
  palette,
  themes,
  fonts,
  fontSizes,
  fontWeights,
  textStyles as typeRoles,
  radii,
  space,
  sizes,
  layout,
  type ColorRole,
} from '@tonic/tokens';

const px = (n: number) => `${n}px`;
const tokensOf = <T extends Record<string, string | number>>(
  o: T,
  f: (v: T[keyof T]) => string = String,
) =>
  Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k, { value: f(v as T[keyof T]) }]),
  );

// dark (charcoal) is the base; [data-theme=mono] on <html> switches to the black-and-white theme
const semanticColors = Object.fromEntries(
  (Object.keys(themes.dark) as ColorRole[]).map((role) => [
    role,
    { value: { base: themes.dark[role], _mono: themes.mono[role] } },
  ]),
);

const textStyles = Object.fromEntries(
  Object.entries(typeRoles).map(([name, s]) => [
    name,
    {
      value: {
        fontFamily: s.family,
        fontSize: px(s.size),
        fontWeight: s.weight,
        lineHeight: String(s.lineHeight),
        ...(s.family === 'mono' ? { fontVariantNumeric: 'tabular-nums' } : {}),
      },
    },
  ]),
);

const button = defineRecipe({
  className: 'button',
  description: 'Text button. PC uses size "pc", the phone uses size "touch".',
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '2',
    fontFamily: 'sans',
    fontWeight: 'semibold',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    textDecoration: 'none',
    _disabled: { opacity: 0.4, cursor: 'not-allowed' },
  },
  variants: {
    kind: {
      primary: {
        bg: 'accent',
        color: 'onAccent',
        _hover: { filter: 'brightness(1.08)' },
      },
      secondary: {
        bg: 'transparent',
        color: 'text',
        borderColor: 'control',
        fontWeight: 'regular',
        _hover: { bg: 'selected' },
      },
      ghost: {
        bg: 'transparent',
        color: 'textSub',
        fontWeight: 'regular',
        _hover: { color: 'text' },
      },
      // destructive actions only, always behind a confirmation
      danger: {
        bg: 'danger',
        color: 'onDanger',
        _hover: { filter: 'brightness(1.08)' },
      },
    },
    size: {
      pc: { h: 'control', px: '4', rounded: 'control', fontSize: '13' },
      touch: {
        h: 'touchLg',
        px: '6',
        rounded: 'pill',
        fontSize: '16',
        w: 'full',
      },
    },
  },
  defaultVariants: { kind: 'secondary', size: 'pc' },
});

const iconButton = defineRecipe({
  className: 'icon-button',
  description: 'Icon-only button. Always give it an aria-label.',
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    color: 'text',
    bg: 'transparent',
    cursor: 'pointer',
    rounded: 'control',
    _hover: { bg: 'selected' },
  },
  variants: {
    size: {
      pc: { w: 'control', h: 'control' },
      touch: { w: 'touch', h: 'touch', rounded: 'pill' },
    },
    outlined: { true: { borderWidth: '1px', borderColor: 'control' } },
    filled: {
      true: {
        bg: 'accent',
        color: 'onAccent',
        rounded: 'pill',
        _hover: { bg: 'accent', filter: 'brightness(1.08)' },
      },
    },
  },
  defaultVariants: { size: 'pc' },
});

const input = defineRecipe({
  className: 'input',
  base: {
    h: 'control',
    px: '3',
    w: 'full',
    rounded: 'control',
    borderWidth: '1px',
    borderColor: 'control',
    bg: 'field',
    color: 'text',
    fontFamily: 'sans',
    fontSize: '14',
    _placeholder: { color: 'textSub' },
    _focusVisible: { outline: 'none', borderColor: 'focus' },
  },
});

const chip = defineRecipe({
  className: 'chip',
  description: 'Toggle chip (shuffle, repeat). Pair with aria-pressed.',
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2',
    h: 'touch',
    px: '4',
    rounded: 'pill',
    borderWidth: '1px',
    borderColor: 'control',
    color: 'text',
    fontSize: '13',
    cursor: 'pointer',
    '&[aria-pressed=true]': {
      bg: 'accent',
      borderColor: 'accent',
      color: 'onAccent',
    },
  },
});

export default defineConfig({
  // utilities and conditions (_hover, _focusVisible...) without Panda's default tokens
  presets: ['@pandacss/preset-base'],
  preflight: true,
  strictTokens: true,
  include: ['./src/**/*.{ts,tsx}'],
  outdir: 'styled-system',
  jsxFramework: 'react',
  conditions: { extend: { mono: '[data-theme=mono] &' } },
  globalCss: {
    'html, body': {
      bg: 'bg',
      color: 'text',
      fontFamily: 'sans',
      fontSize: '14',
      WebkitFontSmoothing: 'antialiased',
    },
    ':focus-visible': {
      outline: '2px solid token(colors.focus)',
      outlineOffset: '2px',
      rounded: 'control',
    },
    '::selection': { bg: 'accent', color: 'onAccent' },
    '*': { scrollbarColor: 'token(colors.line) transparent' },
  },
  theme: {
    tokens: {
      colors: Object.fromEntries(
        Object.entries(palette).map(([k, v]) => [k, tokensOf(v)]),
      ),
      fonts: tokensOf(fonts),
      fontSizes: tokensOf(fontSizes, (v) => px(v as number)),
      fontWeights: tokensOf(fontWeights),
      radii: tokensOf(radii, (v) => px(v as number)),
      spacing: tokensOf(space, (v) => px(v as number)),
      sizes: {
        ...tokensOf({ ...sizes, sidebar: layout.pcSidebar }, (v) =>
          px(v as number),
        ),
        full: { value: '100%' },
      },
    },
    semanticTokens: { colors: semanticColors },
    textStyles,
    recipes: { button, iconButton, input, chip },
  },
});
