import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { Modal, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { useAppTheme } from '@/theme/app-theme';

/** Full-screen QR reader; reports the first code it reads, once. */
export function Scanner({
  onScanned,
  onClose,
}: {
  onScanned: (data: string) => void;
  onClose: () => void;
}) {
  const { theme } = useAppTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const read = useRef(false);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  return (
    <Modal animationType='slide' onRequestClose={onClose}>
      <SafeAreaView
        style={{
          flex: 1,
          gap: theme.space[6],
          padding: theme.layout.phonePaddingX,
          backgroundColor: theme.colors.bg,
        }}
      >
        <Text style={[theme.text.title, { color: theme.colors.text }]}>
          QRコードを読み取る
        </Text>
        <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
          {permission?.granted === false
            ? 'QRコードを読むにはカメラの許可が必要です。設定から Tonic にカメラを許可してください。'
            : 'PCの Tonic の 設定 → スマホ に出ているQRコードを写してください。'}
        </Text>
        <View
          style={{
            flex: 1,
            borderRadius: theme.radii.hero,
            overflow: 'hidden',
          }}
        >
          {permission?.granted && (
            <CameraView
              style={{ flex: 1 }}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                if (read.current) return;
                read.current = true;
                onScanned(data);
              }}
            />
          )}
        </View>
        <Button kind='secondary' label='やめる' onPress={onClose} />
      </SafeAreaView>
    </Modal>
  );
}
