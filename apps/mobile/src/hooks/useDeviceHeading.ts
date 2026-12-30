import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';

/** Foreground-only compass. Location permission is requested by the map controls. */
export function useDeviceHeading(enabled: boolean, onPosition: (coordinate: { latitude: number; longitude: number }) => void) {
  const [heading, setHeading] = useState<number | null>(null);
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    if (!enabled || !active) return;
    let disposed = false;
    let subscription: Location.LocationSubscription | undefined;
    void Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 2, timeInterval: 1000 }, fix => {
      if (!disposed && Number.isFinite(fix.coords.latitude) && Number.isFinite(fix.coords.longitude)) onPosition({ latitude: fix.coords.latitude, longitude: fix.coords.longitude });
    }).then(result => { if (disposed) result.remove(); else subscription = result; }).catch(() => {});
    return () => { disposed = true; subscription?.remove(); };
  }, [enabled, active, onPosition]);
  useEffect(() => {
    setHeading(null);
    if (!enabled || !active) return;
    let disposed = false;
    let subscription: Location.LocationSubscription | undefined;
    void Location.watchHeadingAsync(value => {
      if (disposed) return;
      const degrees = value.trueHeading >= 0 ? value.trueHeading : value.magHeading;
      const next = value.accuracy > 0 && Number.isFinite(degrees) && degrees >= 0 ? degrees % 360 : null;
      // Suppress tiny compass fluctuations, including across the north seam.
      setHeading(previous => previous !== null && next !== null && Math.abs(((next - previous + 540) % 360) - 180) < 3 ? previous : next);
    }, () => { if (!disposed) setHeading(null); }).then(result => {
      if (disposed) result.remove(); else subscription = result;
    }).catch(() => { if (!disposed) setHeading(null); });
    return () => { disposed = true; subscription?.remove(); };
  }, [enabled, active]);
  return heading;
}
