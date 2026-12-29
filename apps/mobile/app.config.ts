/// <reference types="node" />
// runs in Node at build time, not in the app
import { createRequire } from 'node:module';
import { relative } from 'node:path';

import { nativeFontFamily, themes } from '@tonic/tokens';
import {
  withAndroidManifest,
  withAppBuildGradle,
  withProjectBuildGradle,
  type ConfigPlugin,
} from 'expo/config-plugins';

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
  // relative, so the build machine's folders are not embedded in the app's config
  return relative(
    import.meta.dirname,
    resolve(`@expo-google-fonts/${fontPackages[family]}/${weight}/${name}.ttf`),
  );
});

// The SDK's ninja cannot use paths over 259 characters on Windows, and under the Android
// toolchain CMake never shortens object paths (its limit defaults to 1000), so native builds
// of the codegen sources fail in a checkout this deep. Capping it makes CMake hash long object dirs.
const cmakeObjectPathMax = '-DCMAKE_OBJECT_PATH_MAX=259';
// __FILE__ in the C++ code would otherwise embed the build machine's home folder in the published .so files
const cmakeHidePaths = `"-DCMAKE_CXX_FLAGS=-ffile-prefix-map=\${System.getProperty('user.home').replace('\\\\', '/')}=~".toString()`;
// the React Native root plugin evaluates :app right away, so the hook has to be registered before it
const rootPlugin = 'apply plugin: "com.facebook.react.rootproject"';
const withShortCMakeObjectPaths: ConfigPlugin = (expoConfig) =>
  withProjectBuildGradle(expoConfig, (mod) => {
    const gradle = mod.modResults.contents;
    if (gradle.includes(cmakeObjectPathMax)) return mod;
    if (!gradle.includes(rootPlugin)) {
      throw new Error(`android/build.gradle no longer has: ${rootPlugin}`);
    }
    mod.modResults.contents = gradle.replace(
      rootPlugin,
      `subprojects {
  afterEvaluate { project ->
    project.extensions.findByName('android')?.defaultConfig?.externalNativeBuild?.cmake?.arguments?.addAll(['${cmakeObjectPathMax}', ${cmakeHidePaths}])
  }
}

${rootPlugin}`,
    );
    return mod;
  });

// Release builds are signed with Tonic's own key, never the template's public debug key, so nobody else can ship an update.
// Run them through `fnox exec --`, which provides TONIC_KEYSTORE and TONIC_KEYSTORE_PASSWORD.
const releaseSigning = `release {
            def keystore = System.getenv('TONIC_KEYSTORE')
            if (keystore && System.getenv('TONIC_KEYSTORE_PASSWORD')) {
                storeFile file(keystore)
                storePassword System.getenv('TONIC_KEYSTORE_PASSWORD')
                keyAlias 'tonic'
                keyPassword System.getenv('TONIC_KEYSTORE_PASSWORD')
            } else {
                gradle.taskGraph.whenReady { graph ->
                    if (graph.allTasks.any { it.name.contains('Release') }) {
                        throw new GradleException('TONIC_KEYSTORE or TONIC_KEYSTORE_PASSWORD is not set: run the release build with fnox exec -- (and unlock 1Password)')
                    }
                }
            }
        }
        debug {`;
const debugSigning = /signingConfigs \{\n(\s*)debug \{/;
const releaseUsesDebug =
  /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/;
const withReleaseSigning: ConfigPlugin = (expoConfig) =>
  withAppBuildGradle(expoConfig, (mod) => {
    const gradle = mod.modResults.contents;
    if (gradle.includes('TONIC_KEYSTORE')) return mod;
    if (!debugSigning.test(gradle) || !releaseUsesDebug.test(gradle)) {
      throw new Error(
        'android/app/build.gradle signing blocks changed; update withReleaseSigning',
      );
    }
    mod.modResults.contents = gradle
      .replace(
        debugSigning,
        (_, indent) => `signingConfigs {\n${indent}${releaseSigning}`,
      )
      .replace(releaseUsesDebug, '$1signingConfig signingConfigs.release');
    return mod;
  });

const config: ExpoConfig = {
  name: 'Tonic',
  slug: 'tonic',
  version: '1.4.1',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'tonic',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'com.caffelatte23.tonic',
    // Android installs an update only when this is not lower; 1.4.1 → 10401
    versionCode: 10401,
    adaptiveIcon: {
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // a restore would bring back the song DB without the song files
    allowBackup: false,
    // Android 17 asks before an app reaches the PC on the LAN (src/sync/pc.ts requests it)
    permissions: ['android.permission.ACCESS_LOCAL_NETWORK'],
    blockedPermissions: ['android.permission.WRITE_EXTERNAL_STORAGE'],
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    'expo-secure-store',
    // reads the pairing QR code; no video, so no microphone
    ['expo-camera', { recordAudioAndroid: false }],
    // plays with the screen off, from a foreground service; nothing is recorded
    [
      'expo-audio',
      {
        enableBackgroundPlayback: true,
        recordAudioAndroid: false,
        enableBackgroundRecording: false,
      },
    ],
    // the PC serves plain HTTP on the home LAN
    ['expo-build-properties', { android: { usesCleartextTraffic: true } }],
    // without this, 3-button navigation gets a system scrim that ignores the app's theme
    ['expo-navigation-bar', { enforceContrast: false }],
    ['expo-font', { fonts }],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
        backgroundColor: themes.mono.bg,
        dark: {
          image: './assets/images/splash-icon-dark.png',
          backgroundColor: themes.dark.bg,
        },
      },
    ],
  ],
  experiments: { reactCompiler: true },
};

export default withAndroidManifest(
  withReleaseSigning(withShortCMakeObjectPaths(config)),
  (mod) => {
    const manifest = mod.modResults.manifest;
    const legacy = 'android.permission.READ_EXTERNAL_STORAGE';
    const audio = 'android.permission.READ_MEDIA_AUDIO';
    const video = 'android.permission.READ_MEDIA_VIDEO';
    const selected = 'android.permission.READ_MEDIA_VISUAL_USER_SELECTED';
    const legacyAttributes = {
      'android:name': legacy,
      'android:maxSdkVersion': '32',
      'tools:replace': 'android:maxSdkVersion',
    };
    manifest['uses-permission'] = [
      ...(manifest['uses-permission'] ?? []).filter(
        ({ $ }) =>
          ![legacy, audio, video, selected].includes($['android:name']),
      ),
      { $: legacyAttributes },
      ...[audio, video, selected].map((name) => ({
        $: { 'android:name': name },
      })),
    ];
    return mod;
  },
);
