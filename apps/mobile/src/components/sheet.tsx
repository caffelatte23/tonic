import {
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/theme/app-theme';

import type { ReactNode } from 'react';

/** A bottom sheet over the whole screen: what it is about, then its buttons. */
export function Sheet({
  title,
  text,
  visible = true,
  onClose,
  children,
  footer,
}: {
  title: string;
  text?: string;
  visible?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { theme } = useAppTheme();
  const { colors, space, radii } = theme;
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      visible={visible}
      onRequestClose={onClose}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.scrim }}>
        {/* the modal is edge to edge, so Android does not resize it for the keyboard */}
        <KeyboardAvoidingView behavior='padding' style={{ flex: 1 }}>
          <ScrollView
            keyboardShouldPersistTaps='handled'
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'flex-end',
              padding: space[2],
            }}
          >
            <View
              accessibilityViewIsModal
              style={{
                backgroundColor: colors.surface,
                borderRadius: radii.dialog,
                padding: space[5],
                gap: space[3],
              }}
            >
              <Text
                accessibilityRole='header'
                style={[theme.text.sheetTitle, { color: colors.text }]}
              >
                {title}
              </Text>
              {text !== undefined && (
                <Text
                  style={[
                    theme.text.body,
                    { color: colors.textSub, marginBottom: space[3] },
                  ]}
                >
                  {text}
                </Text>
              )}
              <View style={{ gap: space[2] }}>{children}</View>
            </View>
          </ScrollView>
          {footer && (
            <View
              style={{ backgroundColor: colors.surface, padding: space[2] }}
            >
              {footer}
            </View>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
