import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

import { loadPairing } from '@/sync/pc';

export function useSettingsPc() {
  const [pc, setPc] = useState<string | null>();
  useFocusEffect(
    useCallback(() => {
      let focused = true;
      setPc(undefined);
      void loadPairing().then(
        (pairing) => {
          if (focused) setPc(pairing?.pcName ?? null);
        },
        () => {
          if (focused) Alert.alert('PCの接続情報を読み込めませんでした');
        },
      );
      return () => {
        focused = false;
      };
    }, []),
  );
  return pc;
}
