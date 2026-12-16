import { router, Stack, useLocalSearchParams } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon-button';
import { folderRows } from '@/library/phone-folders';
import { useLibrary } from '@/library/use-library';
import { useAppTheme } from '@/theme/app-theme';

function location(key: string) {
  const [volume, ...parts] = key.slice(0, -1).split('/');
  const storage =
    volume === 'external_primary'
      ? '内部ストレージ'
      : 'SD カード（' + volume + '）';
  return [storage, ...parts].join(' / ');
}

export default function PhoneFoldersScreen() {
  const { parent = '' } = useLocalSearchParams<{ parent?: string }>();
  const { phone } = useLibrary();
  const { colors, text, space, layout } = useAppTheme().theme;
  const caption = [text.caption, { color: colors.textSub }];

  return (
    <>
      <Stack.Screen options={{ title: 'フォルダを選ぶ' }} />
      <FlatList
        style={{ backgroundColor: colors.bg }}
        contentContainerStyle={{ padding: layout.phonePaddingX }}
        data={folderRows(phone.scanned, phone.folders, parent)}
        ListHeaderComponent={
          <Text style={[caption, { marginBottom: space[3] }]}>
            {parent
              ? location(parent)
              : '選んだフォルダの中にあるサブフォルダも含めます。'}
          </Text>
        }
        ListEmptyComponent={
          <Text style={caption}>音楽のあるフォルダがありません。</Text>
        }
        renderItem={renderFolder}
      />
    </>
  );
}

type FolderItem = { item: ReturnType<typeof folderRows>[number] };
function renderFolder({ item }: FolderItem) {
  return <FolderRow item={item} />;
}

function FolderRow({ item: { key, count, hasChildren } }: FolderItem) {
  const { parent = '' } = useLocalSearchParams<{ parent?: string }>();
  const { phone } = useLibrary();
  const { colors, sizes, text, space } = useAppTheme().theme;
  const caption = [text.caption, { color: colors.textSub }];
  const included = phone.folders.some((folder) => parent.startsWith(folder));
  const checked = included || phone.folders.includes(key);
  const label =
    location(key) +
    '、' +
    count +
    '曲' +
    (included ? '、選択済みの親に含まれます' : '');
  const toggle = () => phone.toggle(key);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
      }}
    >
      <Pressable
        accessibilityRole='checkbox'
        accessibilityLabel={label}
        accessibilityState={{ checked, disabled: included }}
        disabled={included}
        onPress={toggle}
        style={{
          width: sizes.touchLg,
          minHeight: sizes.touchLg,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Icon
          symbol={checked ? 'check_box' : 'check_box_outline_blank'}
          size={space[6]}
          color={
            included ? colors.textSub : checked ? colors.accent : colors.control
          }
        />
      </Pressable>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={location(key) + 'を開く'}
        disabled={!hasChildren && included}
        accessible={hasChildren}
        onPress={
          hasChildren
            ? () =>
                router.push({
                  pathname: '/phone-folders',
                  params: { parent: key },
                })
            : toggle
        }
        style={{
          flex: 1,
          minHeight: sizes.touchLg,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <View style={{ flex: 1 }}>
          <Text style={[text.body, { color: colors.text }]}>
            {parent ? key.slice(parent.length, -1) : location(key)}
          </Text>
          <Text style={caption}>
            {count}曲{included ? '（親フォルダに含まれます）' : ''}
          </Text>
        </View>
        {hasChildren && (
          <Icon symbol='chevron_right' color={colors.control} size={space[6]} />
        )}
      </Pressable>
    </View>
  );
}
