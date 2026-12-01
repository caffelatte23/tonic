/// <reference types="node" />
// runs in Node at build time, not in the app
import { createRequire } from 'node:module';

import { nativeFontFamily, themes } from '@tonic/tokens';
import { withProjectBuildGradle, type ConfigPlugin } from 'expo/config-plugins';

import type { ExpoConfig } from 'expo/config';

const fontPackages = {
  IBMPlexSansJP: 'ibm-plex-sans-jp',
  IBMPlexMono: 'ibm-plex-mono',
} as const;

const { resolve } = createRequire(import.meta.url);

// Embedded at build time; on Android the file name becomes the fontFamily, so these are exactly the names in nativeFontFamily.
const fonts = [
  ...new Set(Object.values(nativeFontFamily).flatMap(Object.values)),
].map((name) => {
  const [family, weight] = name.split('_') as [
    keyof typeof fontPackages,
    string,
  ];
  return resolve(
    `@expo-google-fonts/${fontPackages[family]}/${weight}/${name}.ttf`,
  );
});

// The SDK's ninja cannot use paths over 259 characters on Windows, and under the Android
// toolchain CMake never shortens object paths (its limit defaults to 1000), so native builds
// of the codegen sources fail in a checkout this deep. Capping it makes CMake hash long object dirs.
const cmakeObjectPathMax = '-DCMAKE_OBJECT_PATH_MAX=259';
const withShortCMakeObjectPaths: ConfigPlugin = (expoConfig) =>
  withProjectBuildGradle(expoConfig, (mod) => {
    if (!mod.modResults.contents.includes(cmakeObjectPathMax)) {
      mod.modResults.contents += `
allprojects {
  afterEvaluate { project ->
    project.extensions.findByName('android')?.defaultConfig?.externalNativeBuild?.cmake?.arguments?.add('${cmakeObjectPathMax}')
  }
}
`;
    }
    return mod;
  });

const config: ExpoConfig = {
  name: 'Tonic',
  slug: 'tonic',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'tonic',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'com.caffelatte23.tonic',
    adaptiveIcon: {
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    ['expo-font', { fonts }],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
        backgroundColor: themes.mono.bg,
        dark: { backgroundColor: themes.dark.bg },
      },
    ],
  ],
  experiments: { reactCompiler: true },
};

export default withShortCMakeObjectPaths(config);
