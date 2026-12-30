import type { PropsWithChildren } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { BlurView } from "expo-blur";

/** Native iOS material; a readable translucent surface over Android map textures. */
export function MapSurface({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <View style={[styles.surface, style]}>
      {Platform.OS === "ios" && (
        <BlurView pointerEvents="none" tint="systemChromeMaterialDark" intensity={85} style={StyleSheet.absoluteFill} />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    overflow: "hidden",
    backgroundColor: Platform.OS === "ios" ? "rgba(30,33,37,0.65)" : "rgba(36,39,43,0.96)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.2)",
  },
});
