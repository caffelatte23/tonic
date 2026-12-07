import { router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';

import { Button } from '@/components/button';
import { groupFacts, groupLines, openedGroup } from '@/library/browse';
import { LineList } from '@/library/line-list';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

/** One artist or one album, named by `groupHref`. */
export default function GroupScreen() {
  const { theme } = useAppTheme();
  const { colors, space, layout } = theme;
  const { view, key } = useLocalSearchParams();
  const { songs } = useLibrary();
  if (songs.status === 'loading') return null;

  const opened =
    songs.status === 'ready' ? openedGroup(songs.find, { view, key }) : null;
  if (!opened)
    return (
      <View style={{ gap: space[6], padding: layout.phonePaddingX }}>
        <Text style={[theme.text.body, { color: colors.textSub }]}>
          このアーティストやアルバムは、もうありません。同期で曲の情報が変わったのかもしれません。
        </Text>
        <Button
          label='ライブラリに戻る'
          onPress={() => router.dismissTo('/')}
        />
      </View>
    );

  const { group } = opened;
  const header = (
    <View
      style={{
        gap: space[1],
        paddingHorizontal: layout.phonePaddingX,
        paddingBottom: space[3],
      }}
    >
      <Text
        accessibilityRole='header'
        style={[theme.text.titleDetail, { color: colors.text }]}
      >
        {group.label}
      </Text>
      {groupFacts(opened.view, group).map((fact) => (
        <Text key={fact} style={[theme.text.body, { color: colors.textSub }]}>
          {fact}
        </Text>
      ))}
    </View>
  );
  return <LineList lines={groupLines(opened.view, group)} header={header} />;
}
