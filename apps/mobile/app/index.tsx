import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, BackHandler, Keyboard, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import MapView, { Marker, Polygon, Polyline, PROVIDER_DEFAULT, type MapType, type Region } from "react-native-maps";
import * as Location from "expo-location";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCampusData } from "../src/hooks/useCampusData";
import { useTransit } from "../src/hooks/useTransit";
import { useDeviceHeading } from "../src/hooks/useDeviceHeading";
import { UserLocationMarker, BusHeadingMarker } from "../src/components/HeadingMarkers";
import { TransitPanel } from "../src/components/TransitPanel";
import { useBusReminders } from "../src/components/BusReminders";
import type { TransitRoute, TransitStop } from "../src/lib/transit";
import { buildingResult, usePlaceSearch } from "../src/hooks/usePlaceSearch";
import { MapBottomSheet, sheetHeights, type SheetPosition } from "../src/components/MapBottomSheet";
import { MapSurface } from "../src/components/MapSurface";
import { useNavigationSession } from "../src/hooks/useNavigationSession";
import { NavigationOverlay } from "../src/components/NavigationOverlay";
import { stepView } from "../src/lib/navigation";
import { formatDistance } from "../src/lib/distance";
import { NavigationPanel } from "../src/components/NavigationPanel";
import { styles } from "../src/components/mapScreenStyles";
import { apiPost } from "../src/lib/api";
import { MAP_CENTER, MAP_UI as UI } from "../src/lib/theme";
import type { RouteOption, SearchResult, TravelMode } from "../src/lib/types";

type IconName = React.ComponentProps<typeof Ionicons>["name"];
type Coordinate = { latitude: number; longitude: number };
const INITIAL_REGION: Region = { ...MAP_CENTER, latitudeDelta: 0.019, longitudeDelta: 0.019 };
const MODES = [
  { value: "walk", label: "Walk", icon: "walk" },
  { value: "bike", label: "Bike", icon: "bicycle" },
  { value: "drive", label: "Drive", icon: "car" },
  { value: "transit", label: "UTS", icon: "bus" },
] as const;
const CATEGORIES: { label: string; query: string; icon: IconName; color: string }[] = [
  { label: "Libraries", query: "library", icon: "book", color: "#9979ED" },
  { label: "Dining", query: "dining", icon: "restaurant", color: "#E99B44" },
  { label: "Parking", query: "parking", icon: "car", color: "#449BFF" },
  { label: "UTS stops", query: "UTS stop", icon: "bus", color: "#E6749A" },
];
const coordinate = (place: SearchResult): Coordinate => ({ latitude: place.position.coordinates[1], longitude: place.position.coordinates[0] });
const placeIcon = (place: SearchResult): IconName => place.kind === "bus_stop" ? "bus" : place.kind === "parking" ? "car" : place.kind === "room" ? "location" : "school";

function PlaceRow({ place, onPress }: { place: SearchResult; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Select ${place.title}`} style={({ pressed }) => [styles.placeRow, pressed && styles.pressed]} onPress={onPress}>
      <View style={styles.placeIcon}><Ionicons name={placeIcon(place)} size={23} color="#FFF" /></View>
      <View style={styles.flex}><Text style={styles.placeTitle} numberOfLines={2}>{place.title}</Text><Text style={styles.placeSubtitle} numberOfLines={1}>{place.subtitle ?? place.kind.replaceAll("_", " ")}</Text></View>
      <Ionicons name="chevron-forward" size={18} color={UI.secondary} />
    </Pressable>
  );
}

export default function HomeScreen() {
  const mapRef = useRef<MapView>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { buildings, offline, checkedAt, closures, refresh, connection, retry, cancel } = useCampusData();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const search = usePlaceSearch(query, searching, buildings);
  const [selected, setSelected] = useState<SearchResult | null>(null);
  const [startingPlace, setStartingPlace] = useState<SearchResult | null>(null);
  const [recent, setRecent] = useState<SearchResult[]>([]);
  const [userCoord, setUserCoord] = useState<Coordinate | null>(null);
  const deviceHeading = useDeviceHeading(!!userCoord, setUserCoord);
  const [followHeading, setFollowHeading] = useState(false);
  const followingRef = useRef(false);
  const navigationRef = useRef<{ active: boolean; stop?: () => void }>({ active: false });
  const [locating, setLocating] = useState(false);
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [activeRouteId, setActiveRouteId] = useState<string | null>(null);
  const goSequence = useRef(0);
  const [goRequest, setGoRequest] = useState<{ routeId: string; token: number } | null>(null);
  const startHandled = useCallback(() => setGoRequest(null), []);
  const [routing, setRouting] = useState(false);
  const [mode, setMode] = useState<TravelMode>("walk");
  const [transitOpen, setTransitOpen] = useState(false);
  const [transitRouteId, setTransitRouteId] = useState<string | null>(null);
  const [transitStopId, setTransitStopId] = useState<string | null>(null);
  const [walkToStopRequested, setWalkToStopRequested] = useState(false);
  const transitEnabled = transitOpen || (mode === 'transit' && !!selected);
  const transit = useTransit(transitEnabled, transitStopId);
  const reminders = useBusReminders(transitEnabled ? transitStopId : null, transit.arrivals);
  const [accessible, setAccessible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (error) scrollRef.current?.scrollTo({ y: 0, animated: true }); }, [error]);
  const [sheetPosition, setSheetPosition] = useState<SheetPosition>("preview");
  const [keyboard, setKeyboard] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [mapType, setMapType] = useState<MapType>("hybrid");
  const [mapOptions, setMapOptions] = useState(false);
  const [tilted, setTilted] = useState(false);
  const [heading, setHeading] = useState(0);
  const cameraRead = useRef({ busy: false, checkedAt: 0 });
  const readCamera = useCallback((force = false) => {
    if (!mapRef.current || cameraRead.current.busy || (!force && Date.now() - cameraRead.current.checkedAt < 80)) return;
    cameraRead.current = { busy: true, checkedAt: Date.now() };
    void mapRef.current.getCamera().then(camera => { setHeading(camera.heading); setTilted(camera.pitch > 10); })
      .catch(() => {}).finally(() => { cameraRead.current.busy = false; });
  }, []);
  const heights = useMemo(() => sheetHeights(height, insets.top, keyboardOpen ? 0 : insets.bottom, keyboard), [height, insets.top, insets.bottom, keyboard, keyboardOpen]);
  const [visibleSheetHeight, setVisibleSheetHeight] = useState(heights.preview);
  const routeRequest = useRef<AbortController | null>(null);
  const closureRevision = JSON.stringify(closures.closures);
  const previousClosures = useRef(closureRevision);
  const currentClosures = useRef(closureRevision);
  currentClosures.current = closureRevision;

  const invalidateRoutes = useCallback(() => {
    routeRequest.current?.abort(); routeRequest.current = null;
    setRouting(false); setRoutes([]); setActiveRouteId(null); setGoRequest(null); setFollowHeading(false);
  }, []);
  useEffect(() => () => { routeRequest.current?.abort(); }, []);
  useEffect(() => {
    if (previousClosures.current !== closureRevision) {
      previousClosures.current = closureRevision;
      const hadRoute = routes.length > 0 || routing;
      invalidateRoutes();
      if (hadRoute) setError("Campus restrictions changed. Request directions again for an updated route.");
    }
  }, [closureRevision, invalidateRoutes, routes.length, routing]);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillChangeFrame" : "keyboardDidShow", event => {
      const overlap = Math.max(0, height - event.endCoordinates.screenY);
      setKeyboardOpen(Platform.OS === "android" || overlap > 0);
      // Android resizes the window; iOS needs an explicit bottom offset.
      setKeyboard(Platform.OS === "ios" ? overlap : 0);
    });
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () => { setKeyboard(0); setKeyboardOpen(false); });
    return () => { show.remove(); hide.remove(); };
  }, [height]);

  const closeSearch = useCallback(() => {
    inputRef.current?.blur(); Keyboard.dismiss(); setSearching(false); setQuery(""); setSheetPosition("preview");
  }, []);
  const closePlace = useCallback(() => { invalidateRoutes(); setSelected(null); setError(null); closeSearch(); }, [invalidateRoutes, closeSearch]);
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (navigationRef.current.active) { navigationRef.current.stop?.(); return true; }
      if (mapOptions) { setMapOptions(false); return true; }
      if (searching) { closeSearch(); return true; }
      if (transitOpen) {
        if (transitStopId) setTransitStopId(null);
        else if (transitRouteId) setTransitRouteId(null);
        else setTransitOpen(false);
        return true;
      }
      if (selected) { closePlace(); return true; }
      if (sheetPosition !== "collapsed") { setSheetPosition("collapsed"); return true; }
      return false;
    });
    return () => back.remove();
  }, [closePlace, closeSearch, mapOptions, searching, selected, sheetPosition, transitOpen, transitRouteId, transitStopId]);
  const changeSheetPosition = useCallback((position: SheetPosition) => {
    if (position !== "expanded") { inputRef.current?.blur(); Keyboard.dismiss(); }
    setSheetPosition(position);
  }, []);
  const selectPlace = useCallback((place: SearchResult) => {
    invalidateRoutes(); setError(null); setSelected(place); setMapOptions(false); closeSearch();
    setTransitOpen(place.kind === 'bus_route' || place.kind === 'bus_stop');
    setTransitRouteId(place.kind === 'bus_route' ? place.routeId ?? place.id : null);
    setTransitStopId(place.kind === 'bus_stop' ? place.id : null);
    if (place.kind === 'bus_route' || place.kind === 'bus_stop') setSelected(null);
    setRecent(old => [place, ...old.filter(p => p.id !== place.id)].slice(0, 4));
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    mapRef.current?.animateToRegion({ ...coordinate(place), latitudeDelta: 0.006, longitudeDelta: 0.006 }, 600);
  }, [invalidateRoutes, closeSearch]);
  const beginSearch = useCallback(() => { setSearching(true); setMapOptions(false); setSheetPosition("expanded"); scrollRef.current?.scrollTo({ y: 0, animated: false }); }, []);
  const searchCategory = (term: string) => { beginSearch(); setQuery(term); Keyboard.dismiss(); inputRef.current?.blur(); };

  const openTransit = () => {
    invalidateRoutes(); setSelected(null); setTransitOpen(true); setTransitRouteId(null); setTransitStopId(null); setError(null); closeSearch();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const showTransitRoute = (route: TransitRoute | null) => {
    setTransitRouteId(route?.id ?? null); setTransitStopId(null); setSheetPosition('preview');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    const coordinates = transit.catalog?.shapes.filter(s => !route || s.routeId === route.id).flatMap(s => s.coordinates.map(([longitude, latitude]) => ({ longitude, latitude })));
    if (coordinates?.length) mapRef.current?.fitToCoordinates(coordinates, { edgePadding: { top: insets.top + 70, left: 35, right: 35, bottom: heights.preview + 25 }, animated: true });
  };
  const showTransitStop = (stop: TransitStop | null) => {
    setTransitStopId(stop?.id ?? null); setSheetPosition('preview'); scrollRef.current?.scrollTo({ y: 0, animated: false });
    if (stop) mapRef.current?.animateToRegion({ latitude: stop.position.coordinates[1], longitude: stop.position.coordinates[0], latitudeDelta: 0.004, longitudeDelta: 0.004 }, 500);
  };

  const locate = useCallback(async () => {
    if (locating) return;
    setLocating(true); setError(null);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") throw new Error("Allow location access in Settings, or select a building and choose Start here.");
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const coord = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      setUserCoord(coord);
      mapRef.current?.animateToRegion({ ...coord, latitudeDelta: 0.006, longitudeDelta: 0.006 }, 600);
    } catch (e) { setError(e instanceof Error && e.message.startsWith("Allow") ? e.message : "Unable to find your location. You can select a building as your starting point."); setSheetPosition("preview"); }
    finally { setLocating(false); }
  }, [locating]);
  const getDirections = useCallback(async () => {
    if (!selected || routing) return;
    invalidateRoutes();
    const request = new AbortController(); routeRequest.current = request;
    const requestedClosures = currentClosures.current;
    setRouting(true); setError(null);
    try {
      let origin = startingPlace ? coordinate(startingPlace) : null;
      if (!origin) {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (request.signal.aborted) return;
        if (permission.status !== "granted") throw new Error("Select a building and choose Start here, or allow location access to use your position.");
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (request.signal.aborted) return;
        origin = { latitude: pos.coords.latitude, longitude: pos.coords.longitude }; setUserCoord(origin);
      }
      const data = await apiPost<{ routes: RouteOption[] }>("/v1/route", {
        origin: mode === "walk" && accessible && startingPlace?.kind === "building"
          ? { locationId: startingPlace.id } : { type: "Point", coordinates: [origin.longitude, origin.latitude] },
        destination: mode === "walk" && accessible && selected.kind === "building"
          ? { locationId: selected.id } : selected.position, mode,
        accessibility: mode === "walk" ? { avoidStairs: accessible, wheelchair: accessible } : undefined, alternatives: true,
      }, request.signal);
      if (request.signal.aborted || routeRequest.current !== request) return;
      if (requestedClosures !== currentClosures.current) throw new Error("Campus restrictions changed. Request directions again.");
      if (!data.routes.length) throw new Error("No route is available. Try another starting point or travel mode.");
      setRoutes(data.routes); setActiveRouteId(data.routes[0]!.id); setSheetPosition("preview");
    } catch (e) { if (!request.signal.aborted) setError(e instanceof Error ? e.message : "Unable to find a route. Please try again."); }
    finally { if (routeRequest.current === request) { setRouting(false); routeRequest.current = null; } }
  }, [accessible, invalidateRoutes, mode, routing, selected, startingPlace]);
  useEffect(() => {
    if (walkToStopRequested && selected && mode === 'walk') { setWalkToStopRequested(false); void getDirections(); }
  }, [walkToStopRequested, selected, mode, getDirections]);

  const activeRoute = useMemo(() => routes.find(r => r.id === activeRouteId) ?? routes[0], [routes, activeRouteId]);
  const go = (route: RouteOption) => {
    setActiveRouteId(route.id);
    if (route.mode === 'transit') {
      setGoRequest(null);
      const boarding = route.steps.find(step => step.transit)?.transit;
      const stop = transit.catalog?.stops.find(s => s.id === boarding?.fromStop);
      if (stop) { setTransitOpen(true); setTransitRouteId(boarding?.routeId ?? null); showTransitStop(stop); }
      else { setSheetPosition('expanded'); scrollRef.current?.scrollToEnd({ animated: true }); }
    } else {
      setFollowHeading(true);
      setGoRequest({ routeId: route.id, token: ++goSequence.current });
    }
  };
  const routeCoords = useMemo(() => activeRoute?.geometry.coordinates.map(([longitude, latitude]) => ({ latitude: latitude!, longitude: longitude! })) ?? [], [activeRoute]);
  const acceptReroute = useCallback((newRoutes: RouteOption[], selectedId: string) => { setRoutes(newRoutes); setActiveRouteId(selectedId); setStartingPlace(null); }, []);
  const followNavigation = useCallback((latitude: number, longitude: number) => {
    setUserCoord({ latitude, longitude });
    if (followingRef.current) mapRef.current?.animateCamera({ center: { latitude, longitude }, zoom: 18 }, { duration: 500 });
  }, []);
  const navigation = useNavigationSession({ route: activeRoute?.mode === 'transit' ? undefined : activeRoute,
    startToken: goRequest?.routeId === activeRoute?.id ? goRequest?.token ?? 0 : 0, onStartHandled: startHandled,
    onLocation: followNavigation, onRoutes: acceptReroute });
  const navigating = navigation.active && !!activeRoute && activeRoute.mode !== 'transit';
  navigationRef.current = { active: navigating, stop: navigation.stop };
  followingRef.current = navigating && navigation.live && followHeading;
  const overview = () => {
    setFollowHeading(false);
    if (routeCoords.length > 1) mapRef.current?.fitToCoordinates(routeCoords, { edgePadding: { top: insets.top + 230, bottom: insets.bottom + 210, left: 42, right: 42 }, animated: true });
    mapRef.current?.animateCamera({ pitch: 0 }, { duration: 400 });
  };
  const recenterNavigation = () => {
    if (!navigating || !navigation.live || !activeRoute) return;
    setFollowHeading(true);
    const first = activeRoute.geometry.coordinates[0];
    mapRef.current?.animateCamera({ center: userCoord ?? (first ? { latitude: first[1]!, longitude: first[0]! } : MAP_CENTER),
      heading: deviceHeading ?? stepView(activeRoute, navigation.progress?.step ?? 0).heading, pitch: 50, zoom: 18 }, { duration: 500 });
  };
  useEffect(() => {
    if (navigating && navigation.live && followHeading && deviceHeading !== null)
      mapRef.current?.animateCamera({ heading: deviceHeading }, { duration: 250 });
  }, [navigating, navigation.live, followHeading, deviceHeading]);
  const wasNavigating = useRef(false);
  useEffect(() => {
    if (navigating && !wasNavigating.current) { Keyboard.dismiss(); setMapOptions(false); recenterNavigation(); }
    if (!navigating && wasNavigating.current) { setFollowHeading(false); mapRef.current?.animateCamera({ heading: 0, pitch: 0 }, { duration: 400 }); setHeading(0); setTilted(false); }
    wasNavigating.current = navigating;
  }, [navigating]);
  useEffect(() => {
    if (!navigating && routeCoords.length > 1) mapRef.current?.fitToCoordinates(routeCoords, { edgePadding: { top: insets.top + 70, left: 42, right: 42, bottom: heights.preview + 28 }, animated: true });
  }, [routeCoords, heights.preview, insets.top, navigating]);
  const suggestions = useMemo(() => {
    const places = buildings.flatMap(b => { const result = buildingResult(b); return result ? [result] : []; });
    return [places.find(p => /^(the )?rotunda$/i.test(p.title)), places.find(p => /rice hall/i.test(p.title))].filter((p): p is SearchResult => !!p);
  }, [buildings]);
  const controlsVisible = !navigating && !searching && sheetPosition !== "expanded" && height - visibleSheetHeight > 330;
  const side = Math.max(12, insets.right + 8);
  const visibleStops = useMemo(() => {
    const stops = transit.catalog?.stops.filter(s => !transitRouteId || s.routeIds.includes(transitRouteId)) ?? [];
    return [...new Map(stops.map(s => [s.providerId ?? s.id, s])).values()];
  }, [transit.catalog, transitRouteId]);

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <MapView ref={mapRef} style={StyleSheet.absoluteFill} provider={PROVIDER_DEFAULT}
        initialRegion={INITIAL_REGION} mapType={navigating ? "standard" : mapType} userInterfaceStyle="dark"
        showsUserLocation={false} showsMyLocationButton={false} showsCompass={false} showsBuildings showsPointsOfInterests
        rotateEnabled pitchEnabled toolbarEnabled={false}
        mapPadding={{ top: insets.top + (navigating ? 210 : 48), left: 12, right: 12, bottom: navigating ? insets.bottom + 190 : Math.min(visibleSheetHeight, heights.preview) }}
        onRegionChange={() => readCamera()} onRegionChangeComplete={() => readCamera(true)}
        onTouchStart={() => setFollowHeading(false)} onPanDrag={() => setFollowHeading(false)}
        onPress={() => { Keyboard.dismiss(); setMapOptions(false); }}>
        {buildings.map(b => {
          const ring = b.geometry.type === "MultiPolygon" ? b.geometry.coordinates[0]?.[0] : b.geometry.coordinates[0];
          if (!ring) return null;
          const highlighted = selected?.id === b.properties.id;
          return <Polygon key={b.properties.id} coordinates={ring.map(([longitude, latitude]) => ({ latitude: latitude!, longitude: longitude! }))}
            fillColor={highlighted ? "rgba(68,155,255,0.28)" : "rgba(165,196,226,0.06)"}
            strokeColor={highlighted ? UI.blue : "rgba(210,228,246,0.24)"} strokeWidth={highlighted ? 2 : 0.5}
            tappable={!navigating} onPress={() => { if (navigating) return; const place = buildingResult(b); if (place) selectPlace(place); }} />;
        })}
        {closures.closures.flatMap(c => (c.geometry.type === "Polygon" ? [c.geometry.coordinates] : c.geometry.coordinates).map((rings, i) =>
          <Polygon key={`closure-${c.id}-${i}`} coordinates={(rings[0] ?? []).map(p => ({ longitude: p[0]!, latitude: p[1]! }))}
            holes={rings.slice(1).map(r => r.map(p => ({ longitude: p[0]!, latitude: p[1]! })))} strokeColor="#FF9A63" fillColor="rgba(235,95,45,0.28)" tappable
            onPress={() => { setError(`${c.name}${closures.stale ? " · may be out of date" : ""}`); setSheetPosition("preview"); }} />))}
        {transitEnabled && transit.catalog?.shapes.filter(s => !transitRouteId || s.routeId === transitRouteId).map(s => <Polyline
          key={`uts-shape-${s.routeId}-${s.id}`} coordinates={s.coordinates.map(([longitude, latitude]) => ({ longitude, latitude }))}
          strokeColor={transit.catalog?.routes.find(r => r.id === s.routeId)?.color ?? UI.blue} strokeWidth={transitRouteId ? 5 : 3} />)}
        {transitEnabled && visibleStops.map(stop => <Marker key={`uts-stop-${stop.id}`} coordinate={{ latitude: stop.position.coordinates[1], longitude: stop.position.coordinates[0] }} title={stop.name}
          onPress={() => { setTransitOpen(true); closeSearch(); showTransitStop(stop); }}>
          <View style={{ backgroundColor: '#FFF', borderColor: transit.catalog?.routes.find(r => r.id === (transitRouteId ?? stop.routeIds[0]))?.color ?? UI.blue, borderWidth: 3, width: 15, height: 15, borderRadius: 8 }} />
        </Marker>)}
        {transitEnabled && transit.live.vehicles.filter(v => !transitRouteId || v.routeId === transitRouteId).map(bus => <BusHeadingMarker key={`uts-bus-${bus.id}`} coordinate={{ latitude: bus.latitude, longitude: bus.longitude }} name={bus.name}
          heading={bus.heading} cameraHeading={heading} color={transit.catalog?.routes.find(r => r.id === bus.routeId)?.color ?? UI.blue} stale={transit.live.status !== 'live'}
          description={transit.live.status === 'live' ? transit.catalog?.routes.find(r => r.id === bus.routeId)?.longName : 'Last known position'}
          onPress={() => { setTransitOpen(true); closeSearch(); showTransitRoute(transit.catalog?.routes.find(r => r.id === bus.routeId) ?? null); }} />)}
        {userCoord && <UserLocationMarker coordinate={userCoord} heading={deviceHeading} cameraHeading={heading} />}
        {routeCoords.length > 1 && <Polyline coordinates={routeCoords} strokeColor="#164A83" strokeWidth={9} />}
        {routeCoords.length > 1 && <Polyline coordinates={routeCoords} strokeColor={UI.blue} strokeWidth={5} />}
        {activeRoute?.accessibility?.notice && routeCoords.length > 1 && <>
        <Marker coordinate={routeCoords[0]!} pinColor={UI.green} title="Outdoor route start" />
        <Marker coordinate={routeCoords.at(-1)!} pinColor="#FF6964" title="Outdoor route end" />
      </>}
      {!activeRoute?.accessibility?.notice && startingPlace && <Marker coordinate={coordinate(startingPlace)} pinColor={UI.green} title={`From ${startingPlace.title}`} />}
        {!activeRoute?.accessibility?.notice && selected && <Marker coordinate={coordinate(selected)} pinColor="#FF6964" title={selected.title} />}
      </MapView>
      {!navigating && !searching && sheetPosition !== "expanded" && <View pointerEvents="box-none" style={[styles.topBar, { top: insets.top + 8, left: Math.max(14, insets.left + 8) }]}>
        <MapSurface style={styles.brandPill}><Ionicons name="navigate" size={16} color={UI.blue} /><Text style={styles.brand}>CavMaps</Text></MapSurface>
      </View>}
      {controlsVisible && <View style={[styles.mapControls, { right: side, bottom: visibleSheetHeight + 16 }]}>
        <MapSurface style={styles.roundControl}><Pressable style={styles.controlButton} accessibilityRole="button" accessibilityLabel="Reset map north" onPress={() => { setFollowHeading(false); mapRef.current?.animateCamera({ heading: 0 }, { duration: 400 }); setHeading(0); }}>
          <View testID="map-compass" style={{ alignItems: 'center', transform: [{ rotate: `${-heading}deg` }] }}><Ionicons name="caret-up" size={14} color="#FF6964" /><Text style={styles.north}>N</Text></View>
        </Pressable></MapSurface>
        <MapSurface style={styles.roundControl}><Pressable style={styles.controlButton} accessibilityRole="button" accessibilityLabel={tilted ? "Switch to 2D map" : "Switch to 3D map"} accessibilityState={{ selected: tilted }} onPress={() => { mapRef.current?.animateCamera({ pitch: tilted ? 0 : 55 }, { duration: 500 }); setTilted(!tilted); }}><Text style={styles.controlText}>{tilted ? "2D" : "3D"}</Text></Pressable></MapSurface>
        <MapSurface style={styles.controlGroup}>
          <Pressable style={styles.controlButton} accessibilityRole="button" accessibilityLabel="Choose map style" accessibilityState={{ expanded: mapOptions }} onPress={() => setMapOptions(!mapOptions)}><Ionicons name="globe-outline" size={27} color={mapOptions ? UI.blue : UI.text} /></Pressable>
          <View style={styles.controlDivider} />
          <Pressable style={styles.controlButton} accessibilityRole="button" accessibilityLabel="Show my location" accessibilityState={{ busy: locating }} disabled={locating} onPress={() => void locate()}>{locating ? <ActivityIndicator color={UI.blue} /> : <Ionicons name="navigate-outline" size={26} color={userCoord ? UI.blue : UI.text} />}</Pressable>
        </MapSurface>
      </View>}
      {mapOptions && controlsVisible && <MapSurface style={[styles.mapOptions, { right: side + 70, bottom: visibleSheetHeight + 20 }]}>
        <Text style={styles.optionsHeading}>Map view</Text>
        {([{ type: "standard", label: "Explore", icon: "map-outline" }, { type: "hybrid", label: "Satellite", icon: "earth-outline" }] as const).map(option =>
          <Pressable key={option.type} accessibilityRole="radio" accessibilityState={{ checked: mapType === option.type }} style={styles.mapOption} onPress={() => { setMapType(option.type); setMapOptions(false); }}>
            <Ionicons name={option.icon} color={UI.blue} size={22} /><Text style={styles.optionText}>{option.label}</Text>{mapType === option.type && <Ionicons name="checkmark" color={UI.blue} size={20} />}
          </Pressable>)}
      </MapSurface>}
      {!navigating && <MapBottomSheet position={sheetPosition} heights={heights} keyboard={keyboard} onPositionChange={changeSheetPosition} onHeightChange={setVisibleSheetHeight}
        header={<View style={styles.searchRow}>
          <View style={styles.searchField}>
            <Ionicons name="search" color={UI.secondary} size={23} />
            <TextInput ref={inputRef} testID="place-search" accessibilityLabel="Search campus places" value={query} onChangeText={text => { setQuery(text); if (!searching) beginSearch(); }} onFocus={beginSearch}
              placeholder="Search CavMaps" placeholderTextColor={UI.secondary} style={styles.searchInput} selectionColor={UI.blue}
              autoCorrect={false} autoCapitalize="none" maxLength={120} returnKeyType="search" keyboardAppearance="dark" onSubmitEditing={() => Keyboard.dismiss()} />
            {search.loading ? <ActivityIndicator color={UI.secondary} /> : !!query && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10} onPress={() => { setQuery(""); inputRef.current?.focus(); }}><Ionicons name="close-circle" color={UI.secondary} size={21} /></Pressable>}
          </View>
          {searching && <Pressable accessibilityRole="button" style={styles.cancelSearch} onPress={closeSearch}><Text style={styles.linkText}>Cancel</Text></Pressable>}
        </View>}>
        <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false} contentContainerStyle={[styles.sheetContent, { paddingBottom: Math.max(22, keyboardOpen ? 16 : insets.bottom + 16) }]}>
          {connection && connection !== "ready" && connection !== "idle" && (
            <View style={styles.statusLine}>
              {connection !== "failed" && <ActivityIndicator color={UI.blue} />}
              <View style={styles.flex} accessibilityLiveRegion="polite">
                <Text style={styles.placeTitle}>{connection === "failed" ? "CavMaps is offline" : "Connecting to CavMaps…"}</Text>
                {connection !== "connecting" && <Text style={styles.placeSubtitle}>
                  {connection === "slow" ? "The server is waking up. This can take about a minute."
                    : connection === "network" ? "Check your connection. We’re still trying."
                    : checkedAt ? "Showing saved campus data. Check your connection." : "Check your connection and try again."}
                </Text>}
              </View>
              <Pressable style={styles.cancelSearch} accessibilityRole="button" onPress={connection === "failed" ? retry : cancel}>
                <Text style={styles.linkText}>{connection === "failed" ? "Retry" : "Cancel"}</Text>
              </Pressable>
            </View>
          )}
          {!searching && error && <Text accessibilityLiveRegion="polite" style={styles.notice}>{error}</Text>}
          {searching && query.trim() ? <>
            <Text style={styles.sectionTitle}>Search results</Text>
            {search.cached && <Text style={styles.notice}>Search unavailable · showing saved campus buildings</Text>}
            {search.loading ? <View style={styles.empty}><ActivityIndicator color={UI.blue} /><Text style={styles.emptyText}>Searching Grounds…</Text></View> : search.results.length ?
              <View style={styles.placeGroup}>{search.results.map(place => <PlaceRow key={place.id} place={place} onPress={() => selectPlace(place)} />)}</View> :
              <View style={styles.empty}><Ionicons name="search-outline" size={34} color={UI.secondary} /><Text style={styles.emptyTitle}>{search.cached ? "No saved places found" : "No places found"}</Text><Text style={styles.emptyText}>{search.cached ? "Reconnect to search all campus places." : "Try a building name, room, or bus stop."}</Text></View>}
          </> : transitOpen && !searching ? <TransitPanel {...transit} reminders={reminders} routeId={transitRouteId} stopId={transitStopId} onRoute={showTransitRoute} onStop={showTransitStop}
            onClose={() => { setTransitOpen(false); setTransitRouteId(null); setTransitStopId(null); }} onRetry={transit.refresh}
            onWalk={stop => { invalidateRoutes(); setTransitOpen(false); setMode('walk'); setSelected({ id: stop.id, title: stop.name, subtitle: 'UTS stop', kind: 'bus_stop', position: stop.position, score: 1 }); closeSearch(); setWalkToStopRequested(true); }} /> : selected && !searching ? <>
            <View style={styles.placeHeading}><View style={styles.flex}><Text style={styles.detailTitle}>{selected.title}</Text><Text style={styles.detailSubtitle}>{selected.subtitle ?? "Campus place"}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close place details" style={styles.closeButton} onPress={closePlace}><Ionicons name="close" color={UI.secondary} size={23} /></Pressable>
            </View>
            <View style={styles.modes}>{MODES.map(item => <Pressable key={item.value} accessibilityRole="button" accessibilityLabel={item.label} accessibilityState={{ selected: mode === item.value }}
              style={[styles.mode, mode === item.value && styles.activeMode]} onPress={() => { invalidateRoutes(); setMode(item.value); setTransitRouteId(null); setTransitStopId(null); setError(null); }}>
              <Ionicons name={item.icon} size={23} color={mode === item.value ? UI.blue : UI.secondary} /><Text style={[styles.modeLabel, mode === item.value && styles.activeText]}>{item.label}</Text>
            </Pressable>)}</View>
            <View style={styles.originRow}><Ionicons name="location" size={17} color={UI.green} /><Text style={styles.originText} numberOfLines={2}>From {startingPlace?.title ?? "My Location"}</Text>{startingPlace && <Pressable accessibilityRole="button" accessibilityLabel="Use my location as starting point" hitSlop={10} onPress={() => { setStartingPlace(null); invalidateRoutes(); }}><Ionicons name="close-circle" size={21} color={UI.secondary} /></Pressable>}</View>
            {mode === "walk" && <Pressable accessibilityRole="checkbox" accessibilityLabel="Stair-free outdoor route" accessibilityState={{ checked: accessible }} style={styles.accessibleRow} onPress={() => { invalidateRoutes(); setAccessible(!accessible); }}><Ionicons name={accessible ? "checkbox" : "square-outline"} size={23} color={accessible ? UI.blue : UI.secondary} /><Text style={styles.bodyText}>Stair-free outdoor route</Text></Pressable>}
            {mode === "drive" && <Text style={styles.notice}>Parking is not guaranteed. Local routes may not include turn restrictions.</Text>}
            {mode === 'transit' && <Text style={styles.notice}>UTS trips include walking to stops and up to one transfer. Times are schedule estimates; check live stop arrivals before boarding.</Text>}
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel="Get directions" accessibilityState={{ busy: routing, disabled: routing }} disabled={routing} style={[styles.primary, routing && styles.disabled]} onPress={() => void getDirections()}>
                {routing ? <ActivityIndicator color="#FFF" /> : <Ionicons name="arrow-redo" size={22} color="#FFF" />}<Text style={styles.primaryText}>{routing ? "Finding route…" : activeRoute ? "Update route" : "Directions"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.secondaryButton} onPress={() => { setStartingPlace(selected); closePlace(); }}><Ionicons name="flag-outline" color={UI.blue} size={19} /><Text style={styles.linkText}>Start here</Text></Pressable>
            </View>
            {routes.length > 0 && <View style={styles.routeList} onLayout={event => scrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true })}>{activeRoute?.accessibility?.notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{activeRoute.accessibility.notice}</Text>}{routes.map(route => <View key={route.id} style={[styles.routeCard, styles.routeOptionRow, activeRoute?.id === route.id && styles.activeRoute]}><Pressable style={styles.flex} accessibilityRole="button" accessibilityLabel={`${route.label}, ${Math.max(1, Math.round(route.durationSeconds / 60))} minutes`} accessibilityState={{ selected: activeRoute?.id === route.id }} onPress={() => { setGoRequest(null); setActiveRouteId(route.id); }}>
              <View style={styles.routeHeading}><Text style={styles.routeTime}>{Math.max(1, Math.round(route.durationSeconds / 60))} <Text style={styles.routeUnit}>min</Text></Text><Ionicons name={activeRoute?.id === route.id ? "checkmark-circle" : "ellipse-outline"} size={24} color={activeRoute?.id === route.id ? UI.blue : UI.secondary} /></View>
              <Text style={styles.bodyText}>{route.label} · {formatDistance(route.distanceMeters)}</Text>
              {route.mode === "drive" && <Text style={styles.placeSubtitle}>{route.traffic?.status === "live" ? `Live traffic · +${Math.round((route.traffic.delaySeconds ?? 0) / 60)} min` : "Live traffic unavailable · estimated"}</Text>}
              {route.transitSummary && <Text style={styles.placeSubtitle}>Estimated arrival {new Date(route.transitSummary.arrivalAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {route.transfers ? `${route.transfers} transfer` : 'Direct bus'}</Text>}
            </Pressable><Pressable accessibilityRole="button" accessibilityLabel={`Go on ${route.label}`} style={styles.routeGo} onPress={() => go(route)}><Text style={styles.routeGoText}>Go</Text></Pressable></View>)}</View>}
            {activeRoute?.transitSummary && <Text style={styles.notice}>{activeRoute.transitSummary.warning}</Text>}
            {activeRoute && activeRoute.mode !== 'transit' && <NavigationPanel key={activeRoute.id} session={navigation} restrictionsStale={closures.stale} route={activeRoute} />}
            {activeRoute && <View style={styles.steps}><Text style={styles.sectionTitle}>Directions</Text>{activeRoute.steps.map((step, index) => <View key={index} style={styles.step}><Text style={styles.stepNumber}>{index + 1}</Text><Text style={[styles.bodyText, styles.flex]}>{step.instruction}</Text></View>)}</View>}
          </> : <>
            {startingPlace && <View style={styles.startNotice}><Ionicons name="flag" size={19} color={UI.green} /><Text style={[styles.bodyText, styles.flex]}>Starting at {startingPlace.title}. Search for your destination.</Text><Pressable accessibilityRole="button" accessibilityLabel="Clear starting point" hitSlop={8} onPress={() => { setStartingPlace(null); invalidateRoutes(); }}><Ionicons name="close-circle" size={22} color={UI.secondary} /></Pressable></View>}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text style={styles.sectionTitle}>Explore Grounds</Text><Pressable accessibilityRole="button" accessibilityLabel="Open UTS buses" onPress={openTransit} style={{ flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 44, paddingHorizontal: 10 }}><Ionicons name="bus" size={20} color={UI.blue} /><Text style={styles.linkText}>UTS</Text></Pressable></View>
            <View style={styles.placeGroup}>{suggestions.length ? suggestions.map(place => <PlaceRow key={place.id} place={place} onPress={() => selectPlace(place)} />) :
              <Pressable accessibilityRole="button" style={styles.placeRow} onPress={() => { mapRef.current?.animateToRegion(INITIAL_REGION, 600); changeSheetPosition("collapsed"); }}><View style={styles.placeIcon}><Ionicons name="school" size={24} color="#FFF" /></View><View style={styles.flex}><Text style={styles.placeTitle}>University of Virginia</Text><Text style={styles.placeSubtitle}>Explore the campus map</Text></View><Ionicons name="chevron-forward" color={UI.secondary} size={18} /></Pressable>}
            </View>
            <Text style={styles.sectionTitle}>Places</Text>
            <View style={styles.categories}>{CATEGORIES.map(category => <Pressable key={category.label} accessibilityRole="button" accessibilityLabel={`Search ${category.label}`} style={styles.category} onPress={() => searchCategory(category.query)}><View style={[styles.categoryIcon, { backgroundColor: category.color }]}><Ionicons name={category.icon} color="#FFF" size={27} /></View><Text style={styles.categoryLabel}>{category.label}</Text></Pressable>)}</View>
            {recent.length > 0 && <><Text style={styles.sectionTitle}>Recently viewed</Text><View style={styles.placeGroup}>{recent.map(place => <PlaceRow key={place.id} place={place} onPress={() => selectPlace(place)} />)}</View></>}
          </>}
          <View style={styles.statusArea}>
            {offline && connection === "ready" && <Pressable accessibilityRole="button" accessibilityLabel="Retry campus connection" onPress={() => void refresh(true)}><Text style={styles.notice}>{checkedAt ? `Offline · campus data saved ${new Date(checkedAt).toLocaleDateString()}` : "Campus information unavailable"} · Tap to retry</Text></Pressable>}
            <View style={styles.statusLine}><Ionicons name={closures.stale ? "information-circle-outline" : "checkmark-circle-outline"} size={16} color={closures.stale ? UI.secondary : UI.green} /><Text style={styles.statusText}>{closures.stale ? "Live closures unavailable · follow posted signs" : closures.closures.length ? `${closures.closures.length} campus notice(s) · tap shaded areas` : "Campus closures are up to date"}</Text></View>
          </View>
        </ScrollView>
      </MapBottomSheet>}
      {navigating && activeRoute && <NavigationOverlay route={activeRoute} session={navigation} destination={selected?.title ?? "Your destination"} restrictionsStale={closures.stale} following={followHeading} onOverview={overview} onRecenter={recenterNavigation} />}
    </View>
  );
}
