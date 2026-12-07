import { memo, type ReactElement, type Ref } from 'react';
import {
  FlatList,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { useAppTheme } from '@/theme/app-theme';

import type { Line } from '@/library/browse';

const keyOf = ({ type, key }: Line) => `${type}:${key}`;

/** Songs, groups and headings, edge to edge. Every line is as tall, so a long list is laid out without measuring. */
export function LineList({
  lines,
  header,
  onOpen,
  ref,
}: {
  lines: Line[];
  header?: ReactElement;
  /** Called with a group line's key. */
  onOpen?: (key: string) => void;
  ref?: Ref<FlatList<Line>>;
}) {
  const { theme } = useAppTheme();
  // the text grows with the phone's font size setting, and the line with it
  const { fontScale } = useWindowDimensions();
  const height = Math.round(theme.sizes.rowPhone * Math.max(1, fontScale));
  const renderLine = ({ item }: { item: Line }) => (
    <LineRow line={item} height={height} onOpen={onOpen} />
  );
  return (
    <FlatList
      ref={ref}
      data={lines}
      keyExtractor={keyOf}
      renderItem={renderLine}
      getItemLayout={(_, index) => ({
        length: height,
        offset: height * index,
        index,
      })}
      ListHeaderComponent={header}
      keyboardShouldPersistTaps='handled'
      keyboardDismissMode='on-drag'
      style={{ flex: 1 }}
    />
  );
}

const LineRow = memo(function LineRow({
  line,
  height,
  onOpen,
}: {
  line: Line;
  height: number;
  onOpen?: (key: string) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const row = {
    height,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: theme.layout.phonePaddingX,
  } as const;

  if (line.type === 'heading')
    return (
      <View style={[row, { alignItems: 'flex-end', paddingBottom: space[2] }]}>
        <Text
          accessibilityRole='header'
          numberOfLines={1}
          style={[theme.text.section, { flex: 1, color: colors.text }]}
        >
          {line.title}
        </Text>
      </View>
    );

  const texts = (
    <View style={{ flex: 1 }}>
      <Text
        numberOfLines={1}
        style={[theme.text.bodyLg, { color: colors.text }]}
      >
        {line.title}
      </Text>
      {line.sub !== '' && (
        <Text
          numberOfLines={1}
          style={[theme.text.caption, { color: colors.textSub }]}
        >
          {line.sub}
        </Text>
      )}
    </View>
  );

  if (line.type === 'group')
    return (
      <Pressable
        accessibilityRole='button'
        onPress={() => onOpen?.(line.key)}
        android_ripple={{ color: colors.selected }}
        style={row}
      >
        {texts}
      </Pressable>
    );

  const data = [theme.text.data, { color: colors.textSub }];
  return (
    <View accessible style={row}>
      {line.no !== undefined && (
        <Text style={[data, { minWidth: space[6], textAlign: 'right' }]}>
          {line.no}
        </Text>
      )}
      {texts}
      <Text style={data}>{line.time}</Text>
    </View>
  );
});
