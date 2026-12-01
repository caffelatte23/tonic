// React Native side of the design system: plain objects for StyleSheet.create().
import {
  themes,
  textStyles,
  radii,
  space,
  sizes,
  icon,
  layout,
  type ThemeName,
} from './tokens.ts';

export type ThemePreference = 'system' | 'dark' | 'mono';

const themePreferences: readonly unknown[] = [
  'system',
  'dark',
  'mono',
] satisfies ThemePreference[];

export function isThemePreference(value: unknown): value is ThemePreference {
  return themePreferences.includes(value);
}

/** "Follow the phone" maps light mode to the mono theme and dark mode to the dark theme. */
export function resolveTheme(
  pref: ThemePreference,
  systemScheme: string | null | undefined,
): ThemeName {
  if (pref !== 'system') return pref;
  return systemScheme === 'light' ? 'mono' : 'dark';
}

// The @expo-google-fonts file names; apps/mobile embeds those files, and on Android the file name is the family.
// RN picks the weight by font file, so each weight is its own family.
export const nativeFontFamily = {
  sans: {
    regular: 'IBMPlexSansJP_400Regular',
    medium: 'IBMPlexSansJP_500Medium',
    semibold: 'IBMPlexSansJP_600SemiBold',
  },
  mono: {
    regular: 'IBMPlexMono_400Regular',
    medium: 'IBMPlexMono_500Medium',
    semibold: 'IBMPlexMono_500Medium',
  },
} as const;

type TextStyleName = keyof typeof textStyles;
export type NativeTextStyle = {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
};

export const nativeText = Object.fromEntries(
  Object.entries(textStyles).map(([name, s]) => [
    name,
    {
      fontFamily: nativeFontFamily[s.family][s.weight],
      fontSize: s.size,
      lineHeight: Math.round(s.size * s.lineHeight),
    },
  ]),
) as Record<TextStyleName, NativeTextStyle>;

export function nativeTheme(name: ThemeName) {
  return {
    name,
    colors: themes[name],
    text: nativeText,
    radii,
    space,
    sizes,
    icon,
    layout,
  };
}

export type NativeTheme = ReturnType<typeof nativeTheme>;
