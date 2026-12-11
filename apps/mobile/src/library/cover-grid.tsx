import { memo, type ReactElement, type Ref } from 'react';
import { FlatList, Pressable, Text } from 'react-native';

import { Cover } from '@/components/cover';
import { useAlbumSheet } from '@/library/use-album-sheet';
import { useAppTheme, useTileWidth } from '@/theme/app-theme';

import type { Line } from '@/library/browse';

/** Albums as two columns of covers, each with its title and artist. Only the rows on screen are drawn. */
export function CoverGrid({
  lines,
  onOpen,
  header,
  initialNumToRender,
  ref,
}: {
  lines: Line[];
  /** Called with an album's key. */
  onOpen: (key: string) => void;
  header?: ReactElement;
  initialNumToRender?: number;
  ref?: Ref<FlatList<Line>>;
}) {
  const { theme } = useAppTheme();
  const { space, layout } = theme;
  const gap = space[4];
  const tile = useTileWidth();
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
      ListHeaderComponent={header}
      initialNumToRender={initialNumToRender}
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

export const Tile = memo(function Tile({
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
  const album = useAlbumSheet(line);
  if (line.type !== 'group') return null;
  return (
    <>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={
          line.sub ? `${line.title}、${line.sub}` : line.title
        }
        onPress={() => onOpen(line.key)}
        {...album.actions}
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
      {album.sheet}
    </>
  );
});
