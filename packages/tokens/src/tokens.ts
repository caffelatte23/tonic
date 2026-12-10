// Tonic design tokens: the single source for desktop (PandaCSS) and mobile (React Native).
// Values come from the "案E 改善版" canvas and ux-design.md §8.

export const palette = {
  charcoal: {
    950: '#0E0F10', // text/icons on the amber accent
    900: '#141517', // desktop player bar
    850: '#18191B', // background
    800: '#202124', // input field
    750: '#232528', // raised surface (mini player)
    700: '#26282B', // selected row
    600: '#303236', // divider
    400: '#6E7175', // control border (3:1 on background)
  },
  sand: {
    100: '#E8E6E1', // primary text on dark
    400: '#9A9892', // secondary text on dark
  },
  gray: {
    0: '#FFFFFF',
    50: '#F2F2F2',
    100: '#F0F0F0',
    200: '#E3E3E3',
    500: '#8A8A8A',
    700: '#5C5C5C',
    950: '#111111',
  },
  red: {
    400: '#F2797B', // destructive on dark
    700: '#B42318', // destructive on light
  },
  amber: {
    500: '#F2A33A',
    800: '#8A5300', // accent text on light toast
  },
} as const;

/** Semantic colors. Every theme defines the same keys. */
export type ColorRole =
  | 'bg'
  | 'surface'
  | 'selected'
  | 'field'
  | 'bar'
  | 'line'
  | 'control'
  | 'text'
  | 'textSub'
  | 'accent'
  | 'onAccent'
  | 'mark'
  | 'toastAction' // the button on a toast, whose ground is the text color
  | 'focus'
  | 'scrim'
  | 'danger'
  | 'onDanger'; // destructive actions only (delete, disconnect)

export type ThemeName = 'dark' | 'mono';

export const themes: Record<ThemeName, Record<ColorRole, string>> = {
  dark: {
    bg: palette.charcoal[850],
    surface: palette.charcoal[750],
    selected: palette.charcoal[700],
    field: palette.charcoal[800],
    bar: palette.charcoal[900],
    line: palette.charcoal[600],
    control: palette.charcoal[400],
    text: palette.sand[100],
    textSub: palette.sand[400],
    accent: palette.amber[500],
    onAccent: palette.charcoal[950],
    mark: palette.amber[500],
    toastAction: palette.amber[800],
    focus: palette.sand[100],
    scrim: '#00000080',
    danger: palette.red[400],
    onDanger: palette.charcoal[950],
  },
  // album art is the only color on screen in this theme
  mono: {
    bg: palette.gray[0],
    surface: palette.gray[50],
    selected: palette.gray[100],
    field: palette.gray[0],
    bar: palette.gray[0],
    line: palette.gray[200],
    control: palette.gray[500],
    text: palette.gray[950],
    textSub: palette.gray[700],
    accent: palette.gray[950],
    onAccent: palette.gray[0],
    mark: palette.gray[950],
    toastAction: palette.gray[0],
    focus: palette.gray[950],
    scrim: '#00000080',
    danger: palette.red[700],
    onDanger: palette.gray[0],
  },
};

export const fonts = {
  sans: "'IBM Plex Sans JP', system-ui, sans-serif",
  // only for data: times, formats, paths, IP addresses, codes
  mono: "'IBM Plex Mono', ui-monospace, monospace",
} as const;

export const fontSizes = {
  11: 11,
  12: 12,
  13: 13,
  14: 14,
  15: 15,
  16: 16,
  17: 17,
  18: 18,
  22: 22,
  24: 24,
  32: 32,
} as const;

export const fontWeights = {
  regular: 400,
  medium: 500,
  semibold: 600,
} as const;

/** Type roles. `size` in px, `lineHeight` as a ratio. */
export const textStyles = {
  display: { family: 'sans', size: 32, weight: 'semibold', lineHeight: 1.2 }, // PC art-led header
  title: { family: 'sans', size: 24, weight: 'semibold', lineHeight: 1.3 }, // screen title
  titleDetail: {
    family: 'sans',
    size: 22,
    weight: 'semibold',
    lineHeight: 1.3,
  }, // phone detail pages
  sheetTitle: { family: 'sans', size: 18, weight: 'semibold', lineHeight: 1.3 },
  section: { family: 'sans', size: 15, weight: 'semibold', lineHeight: 1.5 },
  bodyLg: { family: 'sans', size: 15, weight: 'regular', lineHeight: 1.8 },
  body: { family: 'sans', size: 14, weight: 'regular', lineHeight: 1.7 },
  label: { family: 'sans', size: 13, weight: 'medium', lineHeight: 1.5 },
  caption: { family: 'sans', size: 12, weight: 'regular', lineHeight: 1.6 },
  data: { family: 'mono', size: 12, weight: 'regular', lineHeight: 1.5 },
} as const;

export const radii = {
  thumb: 4,
  control: 4,
  hero: 6,
  toast: 8,
  dialog: 16,
  pill: 9999,
} as const;

export const space = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  7: 28,
  8: 32,
  9: 36,
  10: 40,
} as const;

/** Control heights in px. */
export const sizes = {
  controlSm: 32, // PC inline selects inside sentences
  control: 36, // PC buttons, inputs
  touch: 44, // minimum touch target, phone chips
  touchLg: 52, // phone primary / secondary buttons
  playPhone: 80, // phone now-playing play button
  rowPc: 52,
  rowPhone: 60,
  thumb: 44, // phone song covers, mini player
  recentAlbumPhone: 150,
  miniProgress: 2, // phone mini player progress line
  tabUnderline: 2, // phone library view switch
  emptyIcon: 76, // phone empty library
  scanFrame: 200, // phone pairing: the square the QR code goes in
  scanCorner: 40, // its corner marks
  scanStroke: 3,
  thumbPc: 36,
  playerCoverPc: 56,
  playPc: 40,
  sliderControl: 20,
  sliderRail: 2,
  sliderThumb: 10,
  volumePc: 96,
  albumCoverPc: 200,
  tagCoverPc: 240,
  tagFieldsPc: 352, // minimum space beside the cover before the layout stacks
  albumCoverPhone: 232, // phone album detail
  artistCoverPc: 160,
  albumHeroPc: 180,
  syncBadgePc: 18,
  syncDotPc: 6,
  importRailPc: 4,
  settingsPc: 788, // PC settings column
  welcomePc: 600, // PC first-run column
  welcomeTopPc: 100, // maximum top inset of first-run content
  welcomeFlowPc: 600, // vertical space reserved below the top inset
  welcomeFolderPc: 62, // selected first-run folder row
  welcomeActionPc: 40, // PC first-run primary button
  audioOutputPc: 420, // PC settings output selector
  themePreviewPc: 64, // PC theme picture height
} as const;

export const coverDesign = {
  figureSize: '56%',
  // the phone's now-playing cover casts a shadow in its own color
  glow: { y: 12, blur: 48, opacity: 0.5 },
  figureRadius: {
    circle: '50%',
    rounded: '7%',
    arch: '50% 50% 7% 7%',
    square: '0',
    leaf: '50% 0 50% 0',
  },
  palette: [
    { background: '#1d5555', foreground: '#f4a258' },
    { background: '#292e45', foreground: '#94a4fc' },
    { background: '#532d37', foreground: '#ffce67' },
    { background: '#e3d9c5', foreground: '#be3524' },
    { background: '#3b3833', foreground: '#e7e5df' },
    { background: '#26472c', foreground: '#b1e1a1' },
    { background: '#402717', foreground: '#ffb606' },
    { background: '#192338', foreground: '#5cadE8' },
    { background: '#634865', foreground: '#efceef' },
    { background: '#d4e1da', foreground: '#376858' },
  ],
} as const;

export const icon = { stroke: 1.6, inline: 16, header: 20, tab: 22 } as const;

export const layout = {
  phonePaddingX: 20,
  phonePaddingTop: 20,
  phoneHeader: 44,
  searchEmptyTop: 96,
  pcSidebar: 220,
  pcPaddingX: 36,
  pcPaddingY: 32,
} as const;
