import { memo, type Ref } from 'react';
import { FlatList, Pressable, Text, useWindowDimensions } from 'react-native';

import { Cover } from '@/components/cover';
import { useAppTheme } from '@/theme/app-theme';

import type { Line } from '@/library/browse';

/** Albums as two columns of covers, each with its title and artist. Only the rows on screen are drawn. */
export function CoverGrid({
  lines,
  onOpen,
  ref,
}: {
  lines: Line[];
  /** Called with an album's key. */
  onOpen: (key: string) => void;
  ref?: Ref<FlatList<Line>>;
}) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const { width } = useWindowDimensions();
  const gap = space[4];
  const tile = (width - layout.phonePaddingX * 2 - gap) / 2;
  const renderTile = ({ item }: { item: Line }) => (
    <Tile line={item} width={tile} onOpen={onOpen} />
  );
  return (
    <FlatList
      ref={ref}
      data={lines}
      numColumns={2}
      keyExtractor={({ key }) => key}
      renderItem={renderTile}
      columnWrapperStyle={{ gap }}
      contentContainerStyle={{
        paddingHorizontal: layout.phonePaddingX,
        gap: space[6],
      }}
      keyboardShouldPersistTaps='handled'
      keyboardDismissMode='on-drag'
      style={{ flex: 1 }}
    />
  );
}

const Tile = memo(function Tile({
  line,
  width,
  onOpen,
}: {
  line: Line;
  width: number;
  onOpen: (key: string) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  if (line.type !== 'group') return null;
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={line.sub ? `${line.title}、${line.sub}` : line.title}
      onPress={() => onOpen(line.key)}
      android_ripple={{ color: colors.selected, foreground: true }}
      style={{ width }}
    >
      {line.cover && <Cover track={line.cover} style={{ width }} />}
      <Text
        numberOfLines={1}
        style={[
          theme.text.section,
          { color: colors.text, marginTop: space[2] },
        ]}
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
    </Pressable>
  );
});
