import { Pressable, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RouteOption } from '../lib/types';
import type { NavigationSession } from '../hooks/useNavigationSession';
import { MapSurface } from './MapSurface';
import { meters } from '../lib/navigation';

export const guidanceDistance = (meters: number) => meters < 160.934 ? `${Math.max(0, Math.round(meters * 3.28084 / 10) * 10)} ft` : `${(meters / 1609.344).toFixed(1)} mi`;
function turnIcon(maneuver?: string): React.ComponentProps<typeof Ionicons>['name'] {
  if (maneuver === 'arrive') return 'flag';
  if (maneuver?.includes('left')) return 'arrow-undo';
  if (maneuver?.includes('right')) return 'arrow-redo';
  if (maneuver?.includes('uturn') || maneuver?.includes('u-turn')) return 'return-down-back';
  return 'arrow-up';
}
export function remainingTime(route: RouteOption, session: NavigationSession) {
  const progress = session.progress;
  if (!progress) return route.durationSeconds;
  if (progress.arrived) return 0;
  return route.steps.reduce((seconds, step, index) => {
    if (index < progress.step) return seconds;
    const length = step.geometry.coordinates.reduce((sum, p, i, all) => sum + (i ? meters(all[i - 1]!, p) : 0), 0);
    const fraction = index === progress.step && length > 0 ? Math.min(1, progress.toNext / length) : 1;
    return seconds + step.durationSeconds * fraction;
  }, 0);
}

export function NavigationOverlay({ route, session, destination, restrictionsStale, following, onOverview, onRecenter }: {
  route: RouteOption; session: NavigationSession; destination: string; restrictionsStale: boolean;
  following: boolean; onOverview: () => void; onRecenter: () => void;
}) {
  const insets = useSafeAreaInsets(), { height, width } = useWindowDimensions();
  const compact = height < 700 || width > height;
  const { progress } = session;
  const arrived = progress?.arrived ?? false;
  const index = progress?.step ?? 0;
  const target = progress && !arrived ? Math.min(index + 1, route.steps.length - 1) : index;
  const step = route.steps[target], next = route.steps[target + 1];
  const seconds = remainingTime(route, session);
  const eta = new Date(session.now + seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const unreliable = progress?.poorGps || progress?.offRoute;
  const distance = progress?.remaining ?? route.distanceMeters;
  return <View testID="navigation-overlay" pointerEvents="box-none" style={StyleSheet.absoluteFill}>
    <View pointerEvents="box-none" style={[styles.top, { top: insets.top + 8, left: Math.max(12, insets.left), right: Math.max(12, insets.right) }]}>
      <MapSurface style={styles.banner}>
        <View style={[styles.instructionRow, compact && { padding: 16 }]}>
          <Ionicons name={arrived ? 'flag' : turnIcon(step?.maneuver)} size={compact ? 38 : 48} color="#FFF" />
          <View style={styles.flex} accessibilityLiveRegion="polite">
            <Text testID="maneuver-distance" style={[styles.distance, compact && { fontSize: 27 }]}>{arrived ? 'You have arrived' : !progress ? 'Starting route' : unreliable ? 'Checking location' : guidanceDistance(progress.toNext)}</Text>
            <Text testID="maneuver-instruction" style={[styles.instruction, compact && { fontSize: 18, lineHeight: 24 }]} numberOfLines={3}>{arrived ? destination : step?.instruction}</Text>
          </View>
        </View>
        {!arrived && next && <View style={styles.next}><Ionicons name={turnIcon(next.maneuver)} size={27} color="#DAE3EE" /><Text style={styles.nextText} numberOfLines={2}>Then {next.instruction}</Text></View>}
        {!!session.message && !arrived && <Text style={styles.notice} accessibilityLiveRegion="polite">{session.message}</Text>}
        {restrictionsStale && <Text style={styles.notice}>Live closures unavailable · follow posted signs</Text>}
      </MapSurface>
      {!arrived && <View style={[styles.controls, compact && { flexDirection: 'row' }]}>
        <MapSurface style={styles.circle}><Pressable accessibilityRole="button" accessibilityLabel="Show route overview" style={styles.control} onPress={onOverview}><Ionicons name="git-commit-outline" size={27} color="#FFF" /></Pressable></MapSurface>
        <MapSurface style={styles.circle}><Pressable accessibilityRole="button" accessibilityLabel="Recenter navigation" style={styles.control} onPress={onRecenter}><Ionicons name={following ? 'navigate' : 'navigate-outline'} size={26} color={following ? '#37AAFF' : '#FFF'} /></Pressable></MapSurface>
      </View>}
    </View>
    <View style={[styles.bottom, { bottom: Math.max(12, insets.bottom), left: Math.max(12, insets.left), right: Math.max(12, insets.right) }]}>
      <MapSurface style={styles.summary}>
        <View style={styles.handle} />
        <View style={styles.stats}>
          <View style={styles.stat}><Text testID="navigation-eta" style={styles.value} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{unreliable ? '—' : eta}</Text><Text style={styles.label}>{arrived ? 'arrived' : 'est. arrival'}</Text></View>
          <View style={styles.stat}><Text testID="navigation-minutes" style={styles.value}>{arrived ? 0 : Math.max(1, Math.ceil(seconds / 60))}</Text><Text style={styles.label}>min</Text></View>
          <View style={styles.stat}><Text testID="navigation-remaining" style={styles.value}>{(distance / 1609.344).toFixed(1)}</Text><Text style={styles.label}>mi</Text></View>
        </View>
        <View style={styles.actions}>
          {!arrived && <Pressable accessibilityRole="button" accessibilityLabel="Share ETA" disabled={!!unreliable} style={[styles.share, unreliable && { opacity: 0.4 }]} onPress={() => { void Share.share({ message: `I'm on my way to ${destination}. Estimated arrival: ${eta} (${Math.max(1, Math.ceil(seconds / 60))} min). Shared from CavMaps.` }).catch(() => {}); }}><Ionicons name="share-outline" size={22} color="#37AAFF" /><Text style={styles.shareText}>Share ETA</Text></Pressable>}
          <Pressable accessibilityRole="button" accessibilityLabel={arrived ? 'Finish navigation' : 'Stop navigation'} onPress={session.stop} style={styles.end}><Text style={styles.endText}>{arrived ? 'Done' : 'End'}</Text></Pressable>
        </View>
      </MapSurface>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 }, top: { position: 'absolute' }, banner: { borderRadius: 30 },
  instructionRow: { flexDirection: 'row', alignItems: 'center', gap: 20, padding: 23, backgroundColor: 'rgba(27,42,59,0.86)' },
  distance: { color: '#FFF', fontSize: 32, fontWeight: '700', letterSpacing: -0.7 },
  instruction: { color: '#C5CDD9', fontSize: 23, lineHeight: 30, fontWeight: '500', marginTop: 4 },
  next: { backgroundColor: 'rgba(102,121,143,0.30)', paddingHorizontal: 23, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', gap: 20 },
  nextText: { flex: 1, color: '#E1E7EF', fontSize: 19 },
  notice: { color: '#E5C990', fontSize: 12, lineHeight: 17, paddingHorizontal: 20, paddingVertical: 7 },
  controls: { alignSelf: 'flex-end', gap: 10, marginTop: 12 }, circle: { borderRadius: 30 },
  control: { width: 54, height: 54, justifyContent: 'center', alignItems: 'center' },
  bottom: { position: 'absolute' }, summary: { borderRadius: 30, paddingHorizontal: 16, paddingBottom: 13, backgroundColor: 'rgba(29,45,63,0.91)' },
  handle: { alignSelf: 'center', width: 48, height: 4, borderRadius: 2, backgroundColor: 'rgba(210,223,236,0.35)', marginTop: 9, marginBottom: 18 },
  stats: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 }, stat: { flex: 1, alignItems: 'center' },
  value: { color: '#FFF', fontSize: 29, fontWeight: '600', fontVariant: ['tabular-nums'] },
  label: { color: '#AEBCCD', fontSize: 15, marginTop: 4 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 18 }, share: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  shareText: { color: '#37AAFF', fontSize: 17, fontWeight: '600' },
  end: { backgroundColor: '#B84044', minHeight: 44, minWidth: 74, borderRadius: 15, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  endText: { color: '#FFF', fontSize: 17, fontWeight: '600' },
});
