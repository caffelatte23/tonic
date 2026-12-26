import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/button';
import { Icon } from '@/components/icon-button';
import { Sheet } from '@/components/sheet';
import { useAppTheme } from '@/theme/app-theme';

type Option = {
  label: string;
  checked: boolean;
  disabled?: boolean;
  detail?: string;
  onPress: () => void;
};

export function SettingsPicker({
  label,
  options,
}: {
  label: string;
  options: Option[];
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { colors, text, sizes, space } = useAppTheme().theme;
  const row = {
    minHeight: sizes.touchLg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
  } as const;
  const body = [text.body, { color: colors.text, flex: 1 }];
  return (
    <>
      <Pressable
        accessibilityRole='button'
        accessibilityState={{ expanded: open }}
        style={row}
        android_ripple={{ color: colors.selected }}
        onPress={() => setOpen(true)}
      >
        <Text style={body}>{label}</Text>
        <Text style={[text.body, { color: colors.textSub, flexShrink: 1 }]}>
          {options.find((option) => option.checked)?.label ?? '—'}
        </Text>
        <Icon
          symbol='keyboard_arrow_down'
          color={colors.textSub}
          size={space[6]}
        />
      </Pressable>
      <Sheet title={label} visible={open} onClose={close}>
        <View accessibilityRole='radiogroup' accessibilityLabel={label}>
          {options.map((option) => (
            <Pressable
              key={option.label}
              accessibilityRole='radio'
              accessibilityState={{
                checked: option.checked,
                disabled: option.disabled,
              }}
              disabled={option.disabled}
              style={row}
              android_ripple={{ color: colors.selected }}
              onPress={() => {
                close();
                if (!option.checked) option.onPress();
              }}
            >
              <Text
                style={[body, option.disabled && { color: colors.textSub }]}
              >
                {option.label}
                {option.detail ? '（' + option.detail + '）' : ''}
              </Text>
              {option.checked && (
                <Icon symbol='check' size={space[6]} color={colors.accent} />
              )}
            </Pressable>
          ))}
        </View>
        <Button label='キャンセル' kind='secondary' onPress={close} />
      </Sheet>
    </>
  );
}
