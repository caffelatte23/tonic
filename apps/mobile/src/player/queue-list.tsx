import {
  memo,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  FlatList,
  Pressable,
  Text,
  View,
} from 'react-native';

import { Icon, IconButton } from '@/components/icon-button';
import { player } from '@/player/use-player';
import { useAppTheme, useRowHeight } from '@/theme/app-theme';

import type { Order } from '@tonic/core/queue';
import type { SyncTrack } from '@tonic/core/sync';

/** A row held by its handle, in places of the queue. */
type Drag = {
  /** The first song listed. It stays first while a row is held, also when it ends. */
  first: number;
  from: number;
  /** Where the row goes if it is let go now. */
  to: number;
};

/** Where the list and the finger are, in dp from the top of the list. Changes too often for a state. */
type Motion = {
  scrollY: number;
  viewport: number;
  finger: number;
  /** Where the finger got hold of the row, from the top of the row. */
  grip: number;
  /** The top of the list on the screen: a touch's own position is relative to whatever view it is over. */
  pageY: number;
  startPageY: number;
  /** So that a tap on the handle of a row at the edge does not scroll. */
  moved: boolean;
  /** The list is scrolled from here, so what it reports is late. */
  scrolling: boolean;
  frame: number;
  frameAt: number;
};

/** The mounted rows' handles, by place. */
type Handles = Map<number, ComponentRef<typeof View>>;

const movedBy = 8;
/** How fast the list scrolls with the finger near its edge: dp per second for each dp into the edge, a row high. */
const edgeSpeed = 20;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

/** The current song and the ones after it, in the order they play. A row is moved by its handle. */
export function QueueList({ order }: { order: Order<SyncTrack> }) {
  const { theme } = useAppTheme();
  const height = useRowHeight();
  const [drag, setDrag] = useState<Drag | null>(null);
  const first = drag?.first ?? order.index;
  const last = order.list.length - 1;
  const songs = order.list.slice(first);

  const list = useRef<FlatList<SyncTrack>>(null);
  const [heldTop] = useState(() => new Animated.Value(0));
  const motion = useRef<Motion>({
    scrollY: 0,
    viewport: 0,
    finger: 0,
    grip: 0,
    pageY: 0,
    startPageY: 0,
    moved: false,
    scrolling: false,
    frame: 0,
    frameAt: 0,
  });
  useEffect(() => {
    const now = motion.current;
    return () => cancelAnimationFrame(now.frame);
  }, []);

  const rowAt = (y: number) =>
    Math.floor((y + motion.current.scrollY) / height);
  /** The place the held row is over. */
  const target = () => {
    const { finger, grip, scrollY } = motion.current;
    const row = Math.round((finger - grip + scrollY) / height);
    return clamp(first + row, first + 1, last);
  };
  const hold = () => {
    heldTop.setValue(motion.current.finger - motion.current.grip);
    const to = target();
    setDrag((was) => (was && was.to !== to ? { ...was, to } : was));
  };
  const scrollAtEdge = (frameAt: number) => {
    const now = motion.current;
    const ms = Math.max(0, frameAt - now.frameAt);
    const into =
      Math.min(0, now.finger - height) +
      Math.max(0, now.finger - (now.viewport - height));
    const scrollY = clamp(
      now.scrollY + (into * edgeSpeed * ms) / 1000,
      0,
      Math.max(0, songs.length * height - now.viewport),
    );
    now.scrolling = now.moved && scrollY !== now.scrollY;
    if (now.scrolling) {
      now.scrollY = scrollY;
      list.current?.scrollToOffset({ offset: scrollY, animated: false });
      hold();
    }
    now.frameAt = frameAt;
    now.frame = requestAnimationFrame(scrollAtEdge);
  };
  const letGo = () => {
    cancelAnimationFrame(motion.current.frame);
    motion.current.scrolling = false;
    setDrag(null);
  };

  /** A screen reader stays with the song it moved: the rows keep their places, so its focus has to follow. */
  const handles = useRef<Handles>(new Map());
  const [stepped, setStepped] = useState<{ to: number } | null>(null);
  useEffect(() => {
    const handle = stepped && handles.current.get(stepped.to);
    if (handle) AccessibilityInfo.sendAccessibilityEvent(handle, 'focus');
  }, [stepped]);
  const onStep = (from: number, to: number) => {
    player.move(from, to);
    setStepped({ to });
  };

  const onPlay = (place: number) => {
    player.jump(place);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const renderSong = ({ item, index }: { item: SyncTrack; index: number }) => {
    const place = first + index;
    return (
      <View collapsable={false} style={drag && makeWay(drag, place, height)}>
        <QueueRow
          track={item}
          place={place}
          height={height}
          current={place === order.index}
          canRise={place > order.index + 1}
          canSink={place < last}
          handles={handles}
          onStep={onStep}
          onPlay={onPlay}
        />
      </View>
    );
  };
  const held = drag && order.list[drag.from];
  return (
    <View
      onLayout={({ nativeEvent }) => {
        motion.current.viewport = nativeEvent.layout.height;
      }}
      style={{ flex: 1, overflow: 'hidden' }}
    >
      <FlatList
        ref={list}
        data={songs}
        // by place: the same song can be in the queue twice, and a row let go of is already where it goes
        keyExtractor={(_, index) => String(first + index)}
        renderItem={renderSong}
        getItemLayout={(_, index) => ({
          length: height,
          offset: height * index,
          index,
        })}
        onScroll={({ nativeEvent }) => {
          if (motion.current.scrolling) return;
          motion.current.scrollY = nativeEvent.contentOffset.y;
          if (drag) hold();
        }}
        // each place that a held row passes draws every mounted row again
        windowSize={7}
        // another finger must not change the list under the held row
        pointerEvents={drag ? 'none' : 'auto'}
        style={{ flex: 1 }}
      />
      {/* The handles' touches. Not in the rows: a row scrolled far away is unmounted, and the drag would end with it. */}
      <View
        importantForAccessibility='no'
        collapsable={false}
        onStartShouldSetResponder={({ nativeEvent }) => {
          const row = rowAt(nativeEvent.locationY);
          return drag === null && row > 0 && row < songs.length;
        }}
        onResponderGrant={({ nativeEvent: { locationY, pageY } }) => {
          const row = rowAt(locationY);
          const now = motion.current;
          now.finger = locationY;
          now.grip = locationY + now.scrollY - row * height;
          now.pageY = pageY - locationY;
          now.startPageY = pageY;
          now.moved = false;
          now.frameAt = performance.now();
          now.frame = requestAnimationFrame(scrollAtEdge);
          heldTop.setValue(now.finger - now.grip);
          setDrag({ first, from: first + row, to: first + row });
        }}
        onResponderMove={({ nativeEvent: { pageY, touches } }) => {
          // it may be about the other finger
          if (touches.length > 1) return;
          const now = motion.current;
          now.finger = clamp(pageY - now.pageY, 0, now.viewport);
          if (Math.abs(pageY - now.startPageY) > movedBy) now.moved = true;
          hold();
        }}
        onResponderRelease={() => {
          if (drag) player.move(drag.from, target());
          letGo();
        }}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={letGo}
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          width: theme.space[2] + theme.sizes.touch,
        }}
      />
      {held && (
        <Animated.View
          pointerEvents='none'
          importantForAccessibility='no-hide-descendants'
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: theme.colors.control,
            backgroundColor: theme.colors.surface,
            transform: [{ translateY: heldTop }],
          }}
        >
          <QueueRow track={held} place={drag.from} height={height} />
        </Animated.View>
      )}
    </View>
  );
}

/** The held row leaves its place, and the rows between there and where it would go move up or down by one. */
function makeWay({ from, to }: Drag, place: number, height: number) {
  if (place === from) return { opacity: 0 };
  if (place > from && place <= to)
    return { transform: [{ translateY: -height }] };
  if (place < from && place >= to)
    return { transform: [{ translateY: height }] };
  return null;
}

const steps = {
  up: { by: -1, label: '上へ' },
  down: { by: 1, label: '下へ' },
};
const isStep = (name: string): name is keyof typeof steps => name in steps;

const QueueRow = memo(function QueueRow({
  track,
  place,
  height,
  current = false,
  canRise = false,
  canSink = false,
  handles,
  onStep,
  onPlay,
}: {
  track: SyncTrack;
  place: number;
  height: number;
  current?: boolean;
  canRise?: boolean;
  canSink?: boolean;
  handles?: RefObject<Handles>;
  onStep?: (from: number, to: number) => void;
  onPlay?: (place: number) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space, sizes } = theme;
  const artist = track.artist ?? track.albumArtist;
  const texts = (
    <>
      <Text
        numberOfLines={1}
        style={[
          theme.text.bodyLg,
          { color: current ? colors.mark : colors.text },
        ]}
      >
        {track.title}
      </Text>
      {artist !== null && (
        <Text
          numberOfLines={1}
          style={[theme.text.caption, { color: colors.textSub }]}
        >
          {artist}
        </Text>
      )}
    </>
  );
  const textArea = { flex: 1, height, justifyContent: 'center' } as const;
  return (
    <View
      style={{
        height,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space[2],
        paddingHorizontal: space[2],
        backgroundColor: current ? colors.selected : undefined,
      }}
    >
      {current ? (
        <>
          <View style={{ width: sizes.touch }} />
          <View
            accessible
            accessibilityState={{ selected: true }}
            style={textArea}
          >
            {texts}
          </View>
        </>
      ) : (
        <>
          <View
            ref={(handle) => {
              if (handle) handles?.current.set(place, handle);
              else handles?.current.delete(place);
            }}
            accessible
            accessibilityRole='button'
            accessibilityLabel={`${track.title} を移動`}
            accessibilityActions={[
              ...(canRise ? [{ name: 'up', label: steps.up.label }] : []),
              ...(canSink ? [{ name: 'down', label: steps.down.label }] : []),
            ]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (isStep(actionName))
                onStep?.(place, place + steps[actionName].by);
            }}
            style={{
              width: sizes.touch,
              height: sizes.touch,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon symbol='drag_handle' size={space[6]} color={colors.textSub} />
          </View>
          <Pressable
            accessibilityRole='button'
            onPress={() => onPlay?.(place)}
            android_ripple={{ color: colors.selected }}
            style={textArea}
          >
            {texts}
          </Pressable>
          <IconButton
            symbol='close'
            label={`${track.title} をキューから外す`}
            onPress={() => player.remove(place)}
          />
        </>
      )}
    </View>
  );
});
