import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect } from 'react';
import { Text, View } from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

import type { ViewStyle } from 'react-native';

// the frame's four corner marks, each drawn with two of its borders
const corners = (w: number): Record<string, ViewStyle> => ({
  topLeft: { top: 0, left: 0, borderTopWidth: w, borderLeftWidth: w },
  topRight: { top: 0, right: 0, borderTopWidth: w, borderRightWidth: w },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: w, borderLeftWidth: w },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: w,
    borderRightWidth: w,
  },
});

/** A square QR reader with a frame to aim at; reports every code it reads. */
export function Scanner({ onScanned }: { onScanned: (data: string) => void }) {
  const { theme } = useAppTheme();
  const { colors, sizes } = theme;
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  return (
    <View
      style={{
        aspectRatio: 1,
        maxHeight: '60%',
        alignSelf: 'center',
        width: '100%',
        borderRadius: theme.radii.hero,
        overflow: 'hidden',
        backgroundColor: colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {permission?.granted && (
        <CameraView
          style={{ position: 'absolute', inset: 0 }}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => onScanned(data)}
        />
      )}
      {permission?.granted === false ? (
        <Text
          style={[
            theme.text.body,
            {
              color: colors.textSub,
              textAlign: 'center',
              padding: theme.space[6],
            },
          ]}
        >
          QRコードを読むにはカメラの許可が必要です。設定から Tonic
          にカメラを許可してください。
        </Text>
      ) : (
        <View style={{ width: sizes.scanFrame, aspectRatio: 1 }}>
          {Object.entries(corners(sizes.scanStroke)).map(([name, corner]) => (
            <View
              key={name}
              style={[
                corner,
                {
                  position: 'absolute',
                  width: sizes.scanCorner,
                  height: sizes.scanCorner,
                  borderColor: colors.accent,
                },
              ]}
            />
          ))}
        </View>
      )}
    </View>
  );
}
