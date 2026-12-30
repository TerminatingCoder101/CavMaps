import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Animated, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { MapSurface } from "./MapSurface";

export type SheetPosition = "collapsed" | "preview" | "expanded";

export function sheetHeights(height: number, top: number, bottom: number, keyboard: number) {
  const expanded = Math.max(160, height - top - keyboard - 12);
  return {
    collapsed: Math.min(expanded, 98 + bottom),
    preview: Math.min(expanded, Math.max(320, Math.min(440, height * 0.46))),
    expanded,
  };
}

export function MapBottomSheet({ position, heights, keyboard, onPositionChange, onHeightChange, header, children }: {
  position: SheetPosition;
  heights: Record<SheetPosition, number>;
  keyboard: number;
  onPositionChange: (position: SheetPosition) => void;
  onHeightChange: (height: number) => void;
  header: ReactNode;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const sheetWidth = Math.min(width - 16, 560);
  const animatedHeight = useRef(new Animated.Value(heights[position])).current;
  const currentHeight = useRef(heights[position]);
  const dragStart = useRef(heights[position]);
  useEffect(() => {
    const id = animatedHeight.addListener(({ value }) => { currentHeight.current = value; });
    return () => animatedHeight.removeListener(id);
  }, [animatedHeight]);
  useEffect(() => {
    onHeightChange(heights[position]);
    const animation = Animated.spring(animatedHeight, { toValue: heights[position], damping: 28, stiffness: 260, mass: 0.85, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [animatedHeight, heights, position, onHeightChange]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 5,
    onPanResponderGrant: () => { animatedHeight.stopAnimation(); dragStart.current = currentHeight.current; },
    onPanResponderMove: (_, gesture) => {
      animatedHeight.setValue(Math.max(heights.collapsed, Math.min(heights.expanded, dragStart.current - gesture.dy)));
    },
    onPanResponderRelease: (_, gesture) => {
      const projected = currentHeight.current - gesture.vy * 110;
      const closest = (Object.keys(heights) as SheetPosition[]).reduce((best, next) =>
        Math.abs(heights[next] - projected) < Math.abs(heights[best] - projected) ? next : best, "collapsed");
      onPositionChange(closest);
      // Also snap back when the gesture ends at the already selected position.
      Animated.spring(animatedHeight, { toValue: heights[closest], useNativeDriver: false, damping: 28, stiffness: 260 }).start();
    },
    onPanResponderTerminate: () => { Animated.spring(animatedHeight, { toValue: heights[position], useNativeDriver: false }).start(); },
  }), [animatedHeight, heights, onPositionChange, position]);

  return (
    <Animated.View style={[styles.wrapper, { width: sheetWidth, left: (width - sheetWidth) / 2, height: animatedHeight, bottom: keyboard }]}>
      <MapSurface style={styles.surface}>
        <View {...pan.panHandlers}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={position === "expanded" ? "Collapse place sheet" : "Expand place sheet"}
            accessibilityHint="You can also drag this handle up or down."
            onPress={() => onPositionChange(position === "expanded" ? "preview" : "expanded")}
            style={styles.handleTarget}
          ><View style={styles.handle} /></Pressable>
        </View>
        {header}
        <View style={[styles.content, position === "collapsed" && { opacity: 0 }]} pointerEvents={position === "collapsed" ? "none" : "auto"} accessibilityElementsHidden={position === "collapsed"} importantForAccessibility={position === "collapsed" ? "no-hide-descendants" : "auto"}>
          {children}
        </View>
      </MapSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: { position: "absolute", shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 20, shadowOffset: { width: 0, height: -3 } },
  surface: { flex: 1, borderTopLeftRadius: 34, borderTopRightRadius: 34 },
  handleTarget: { height: 27, alignItems: "center", justifyContent: "center" },
  handle: { width: 44, height: 5, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.3)" },
  content: { flex: 1, overflow: "hidden" },
});
