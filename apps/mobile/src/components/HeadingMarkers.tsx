import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Marker } from 'react-native-maps';

export const relativeHeading = (heading: number, camera: number) => ((heading - camera) % 360 + 360) % 360;

// Custom marker views face the screen on both native providers. Rotate their
// directional artwork relative to the camera; MapKit does not support `flat`.
export function UserLocationMarker({ coordinate, heading, cameraHeading }: {
  coordinate: { latitude: number; longitude: number }; heading: number | null; cameraHeading: number;
}) {
  return <Marker testID="self-marker" coordinate={coordinate} anchor={{ x: 0.5, y: 0.5 }} centerOffset={{ x: 0, y: 0 }} zIndex={30} title="Your location" tracksViewChanges>
    <View style={styles.radar} collapsable={false}>
      {heading !== null && <View testID="self-heading" style={[styles.radar, styles.direction, { transform: [{ rotate: `${relativeHeading(heading, cameraHeading)}deg` }] }]}><View style={styles.cone} /></View>}
      <View style={styles.halo} /><View style={styles.dot} />
    </View>
  </Marker>;
}

export function BusHeadingMarker({ coordinate, heading, cameraHeading, color, name, description, stale, onPress }: {
  coordinate: { latitude: number; longitude: number }; heading: number; cameraHeading: number;
  color: string; name: string; description?: string; stale: boolean; onPress: () => void;
}) {
  return <Marker testID={`bus-marker-${name}`} coordinate={coordinate} anchor={{ x: 0.5, y: 0.5 }} centerOffset={{ x: 0, y: 0 }} title={`Bus ${name}`} description={description} onPress={onPress} zIndex={10} tracksViewChanges>
    <View style={[styles.bus, { opacity: stale ? 0.5 : 1 }]} collapsable={false}>
      <View testID={`bus-heading-${name}`} style={[styles.bus, styles.direction, { transform: [{ rotate: `${relativeHeading(heading, cameraHeading)}deg` }] }]}>
        <View style={styles.arrowOutline} /><View style={[styles.arrow, { borderBottomColor: color }]} />
      </View>
      <View style={[styles.busBadge, { backgroundColor: color }]}><Ionicons name="bus" size={19} color="#111" /></View>
    </View>
  </Marker>;
}

const styles = StyleSheet.create({
  radar: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  direction: { position: 'absolute', top: 0, left: 0 },
  cone: { position: 'absolute', top: 2, width: 0, height: 0, borderLeftWidth: 23, borderRightWidth: 23, borderTopWidth: 34, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: 'rgba(44,145,255,0.30)' },
  halo: { position: 'absolute', width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(44,145,255,0.20)' },
  dot: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#2589FF', borderWidth: 3, borderColor: '#FFF' },
  bus: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center' },
  busBadge: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: '#FFF', alignItems: 'center', justifyContent: 'center' },
  arrowOutline: { position: 'absolute', top: 0, borderLeftWidth: 9, borderRightWidth: 9, borderBottomWidth: 13, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: '#FFF' },
  arrow: { position: 'absolute', top: 3, borderLeftWidth: 6, borderRightWidth: 6, borderBottomWidth: 9, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
});
