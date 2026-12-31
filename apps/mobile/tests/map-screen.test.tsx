import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AppState, Keyboard, Platform, Share, type AppStateStatus, type KeyboardEvent } from "react-native";
import * as Location from "expo-location";
import HomeScreen from "../app/index";
import { apiGet, apiPost } from "../src/lib/api";
import { buildings, rice, rotunda, route } from "./fixtures";
import { sheetHeights } from "../src/components/MapBottomSheet";
import type { ClosureSnapshot } from "../src/services/campus";

const mockCamera = jest.requireMock("react-native-maps").mockCamera;
const mockRefresh = jest.fn();
const mockCancel = jest.fn();
let mockConnection = "ready";
let mockClosures: ClosureSnapshot;
jest.mock("../src/hooks/useCampusData", () => ({
  useCampusData: () => ({ buildings: require("./fixtures").buildings, offline: false, checkedAt: null, closures: mockClosures, refresh: mockRefresh, connection: mockConnection, retry: mockRefresh, cancel: mockCancel }),
}));
jest.mock("../src/hooks/useTransit", () => ({ useTransit: () => ({ catalog: null, live: {status:'unavailable',vehicles:[],routes:[],checkedAt:null}, arrivals:{status:'unavailable',arrivals:[],checkedAt:null},loading:false,offline:false,now:Date.now(),refresh:jest.fn() }) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockConnection = "ready";
  mockClosures = { closures: [], stale: false, configured: true, checkedAt: null };
  jest.mocked(apiGet).mockResolvedValue({ results: [rice] });
  jest.mocked(apiPost).mockResolvedValue({ routes: [route] });
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: "granted" } as never);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue({ coords: { latitude: 38.031, longitude: -78.511 } } as never);
  jest.mocked(Location.watchPositionAsync).mockResolvedValue({ remove: jest.fn() });
});
const press = (label: string) => fireEvent.press(screen.getByRole("button", { name: label }));
async function searchFor(query: string) {
  await fireEvent(screen.getByLabelText("Search campus places"), "focus");
  await fireEvent.changeText(screen.getByLabelText("Search campus places"), query);
  await waitFor(() => expect(screen.queryByText("Searching Grounds…")).toBeNull());
}

test("a slow wake keeps the map visible and offers cancel and retry", async () => {
  mockConnection = "slow";
  const view = await render(<HomeScreen />);
  expect(screen.getByTestId("native-map")).toBeTruthy();
  expect(screen.getByText("Connecting to CavMaps…")).toBeTruthy();
  expect(screen.getByText(/server is waking up/)).toBeTruthy();
  await press("Cancel");
  expect(mockCancel).toHaveBeenCalledTimes(1);
  mockConnection = "failed";
  await view.rerender(<HomeScreen />);
  await press("Retry");
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  mockConnection = "ready";
  await view.rerender(<HomeScreen />);
  expect(screen.queryByText("Retry")).toBeNull();
});

test("bottom search opens, selects a place, and returns to browsing", async () => {
  await render(<HomeScreen />);
  expect(screen.queryByText(/iOS.*Android/)).toBeNull();
  expect(screen.getByText("CavMaps")).toBeTruthy();
  await searchFor("rice");
  expect(apiGet).toHaveBeenCalledWith("/v1/search?q=rice&limit=12", expect.any(AbortSignal));
  await press("Select Rice Hall");
  expect(screen.getByLabelText("Search campus places").props.value).toBe("");
  expect(screen.queryByText("Search results")).toBeNull();
  expect(screen.getByRole("button", { name: "Get directions" })).toBeTruthy();
  expect(mockCamera.animateToRegion).toHaveBeenCalledWith(expect.objectContaining({ longitude: -78.511 }), 600);
  await press("Close place details");
  expect(screen.getByText("Recently viewed")).toBeTruthy();
});

test("map style, north, 3D, and location controls invoke the native map", async () => {
  await render(<HomeScreen />);
  expect(screen.getByTestId("native-map").props.mapType).toBe("hybrid");
  await press("Choose map style");
  await fireEvent.press(screen.getByRole("radio", { name: /Explore/ }));
  expect(screen.getByTestId("native-map").props.mapType).toBe("standard");
  await press("Switch to 3D map");
  expect(mockCamera.animateCamera).toHaveBeenCalledWith({ pitch: 55 }, { duration: 500 });
  await press("Switch to 2D map");
  await press("Reset map north");
  expect(mockCamera.animateCamera).toHaveBeenCalledWith({ heading: 0 }, { duration: 400 });
  await press("Show my location");
  expect(Location.getCurrentPositionAsync).toHaveBeenCalled();
  expect(screen.getByTestId("self-marker")).toBeTruthy();
  expect(screen.getByTestId("native-map").props.showsUserLocation).toBe(false);
});

test("category shortcuts search and empty results have a cancel path", async () => {
  jest.mocked(apiGet).mockResolvedValue({ results: [] });
  await render(<HomeScreen />);
  await press("Search Parking");
  await waitFor(() => expect(screen.getByText("No places found")).toBeTruthy());
  expect(apiGet).toHaveBeenCalledWith("/v1/search?q=parking&limit=12", expect.any(AbortSignal));
  expect(screen.getByText("No places found")).toBeTruthy();
  await press("Cancel");
  expect(screen.getByText("Explore Grounds")).toBeTruthy();
});

test("Start here routes without GPS, preserves accessibility, and previews steps", async () => {
  await render(<HomeScreen />);
  await press("Select Rice Hall"); await press("Start here"); await press("Select The Rotunda");
  jest.mocked(apiPost).mockResolvedValueOnce({routes:[{...route,accessibility:{notice:"Outdoor path, entrance unverified"}}]});
  await fireEvent.press(screen.getByRole("checkbox", { name: "Stair-free outdoor route" }));
  await press("Get directions");
  expect(apiPost).toHaveBeenCalledWith("/v1/route", expect.objectContaining({
    origin: {locationId: rice.id}, destination: {locationId: rotunda.id}, mode: "walk", accessibility: { avoidStairs: true, wheelchair: true },
  }), expect.any(AbortSignal));
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(screen.getByText("Outdoor path, entrance unverified")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Fastest, 10 minutes", selected: true })).toBeTruthy();
  expect(mockCamera.fitToCoordinates).toHaveBeenCalled();
  await press("Next step");
  expect(screen.getByText("Route preview · Step 2/2")).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Start navigation' })).toBeNull();
  await press("Go on Fastest");
  expect(Location.watchPositionAsync).toHaveBeenCalled();
  await press("Stop navigation");
  expect(screen.getByText("Navigation stopped.")).toBeTruthy();
  await press('Go on Fastest');
  expect(screen.getByTestId('navigation-overlay')).toBeTruthy();
});

test("denied GPS explains how to choose a starting building", async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: "denied" } as never);
  await render(<HomeScreen />); await press("Select The Rotunda"); await press("Get directions");
  expect(screen.getByText(/Select a building and choose Start here/)).toBeTruthy();
  expect(apiPost).not.toHaveBeenCalled();
});

test("closing a place cancels directions without restoring the old route", async () => {
  let resolve!: (value: unknown) => void;
  jest.mocked(apiPost).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  await render(<HomeScreen />); await press("Select The Rotunda"); await press("Get directions");
  const signal = jest.mocked(apiPost).mock.calls[0]![2]!;
  await press("Close place details");
  expect(signal.aborted).toBe(true);
  await act(async () => { resolve({ routes: [route] }); });
  expect(screen.queryByRole("button", { name: "Get directions" })).toBeNull();
  expect(screen.queryByText("Route preview · Step 1/2")).toBeNull();
  expect(screen.getByText("Explore Grounds")).toBeTruthy();
});

test("alternative routes update the selected route and map geometry", async () => {
  const shortest = { ...route, id: "walk-shortest", label: "Shortest", durationSeconds: 540, distanceMeters: 720 };
  jest.mocked(apiPost).mockResolvedValue({ routes: [route, shortest] });
  await render(<HomeScreen />); await press("Select The Rotunda"); await press("Get directions");
  await press("Shortest, 9 minutes");
  expect(screen.getByRole("button", { name: "Shortest, 9 minutes", selected: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Fastest, 10 minutes", selected: false })).toBeTruthy();
  expect(mockCamera.fitToCoordinates).toHaveBeenCalledTimes(2);
  await press('Go on Fastest');
  expect(screen.queryByRole('button', { name: 'Get directions' })).toBeNull();
  expect(screen.getByTestId('navigation-overlay')).toBeTruthy();
});

test('compass and device radar follow heading changes relative to the camera', async () => {
  await render(<HomeScreen />);
  await press('Show my location');
  const headingCallback = jest.mocked(Location.watchHeadingAsync).mock.calls.at(-1)![0];
  await act(async () => { headingCallback({ trueHeading: 120, magHeading: 110, accuracy: 3 }); });
  expect(mockCamera.animateCamera).not.toHaveBeenCalledWith({ heading: 120 }, { duration: 250 });
  mockCamera.getCamera.mockResolvedValueOnce({ heading: 90, pitch: 0 });
  await fireEvent(screen.getByTestId('native-map'), 'regionChange');
  expect(screen.getByTestId('map-compass').props.style.transform).toEqual([{ rotate: '-90deg' }]);
  expect(screen.getByTestId('self-heading').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '30deg' }] })]));
  await press('Reset map north');
  expect(screen.getByTestId('self-heading').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '120deg' }] })]));
  const cameraCalls = mockCamera.animateCamera.mock.calls.length;
  await act(async () => { headingCallback({ trueHeading: -1, magHeading: 200, accuracy: 2 }); });
  expect(mockCamera.animateCamera).toHaveBeenCalledTimes(cameraCalls);
  await act(async () => { headingCallback({ trueHeading: -1, magHeading: 0, accuracy: 0 }); });
  expect(screen.queryByTestId('self-heading')).toBeNull();
});

test('Go replaces browsing with live walking guidance, advances turns, shares ETA and ends at arrival', async () => {
  const a = [-78.511, 38.031], b = [-78.5105, 38.031], c = [-78.5105, 38.0315], d = [-78.511, 38.0315];
  const walking = { ...route, durationSeconds: 360, distanceMeters: 144,
    geometry: { type: 'LineString', coordinates: [a, b, c, d] },
    steps: [
      { ...route.steps[0], instruction: 'Walk east', maneuver: 'depart', durationSeconds: 120, geometry: { type: 'LineString', coordinates: [a, b] } },
      { ...route.steps[0], instruction: 'Turn left onto Garden Walk', maneuver: 'left', durationSeconds: 120, geometry: { type: 'LineString', coordinates: [b, c] } },
      { ...route.steps[0], instruction: 'Turn left onto University Walk', maneuver: 'left', durationSeconds: 120, geometry: { type: 'LineString', coordinates: [c, d] } },
      { ...route.steps[1], geometry: { type: 'LineString', coordinates: [d] } },
    ] };
  jest.mocked(apiPost).mockResolvedValue({ routes: [walking] });
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  await render(<HomeScreen />); await press('Show my location');
  const headingCallback = jest.mocked(Location.watchHeadingAsync).mock.calls.at(-1)![0];
  await press('Select The Rotunda'); await press('Get directions'); await press('Go on Fastest');
  expect(screen.queryByLabelText('Search campus places')).toBeNull();
  expect(screen.getByTestId('native-map').props.mapType).toBe('standard');
  expect(screen.getByTestId('navigation-overlay')).toBeTruthy();
  const gps = jest.mocked(Location.watchPositionAsync).mock.calls.at(-1)![1];
  const emit = async (p: number[], accuracy = 5) => act(async () => { gps({ coords: { longitude: p[0], latitude: p[1], accuracy }, timestamp: Date.now() } as Location.LocationObject); });
  await emit(a);
  expect(screen.getByTestId('maneuver-instruction').props.children).toBe('Turn left onto Garden Walk');
  expect(screen.getByText('Then Turn left onto University Walk')).toBeTruthy();
  expect(screen.getByTestId('navigation-minutes').props.children).toBe(6);
  await press('Share ETA'); expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('The Rotunda') }));
  await act(async () => { headingCallback({ trueHeading: 135, magHeading: 130, accuracy: 3 }); });
  expect(mockCamera.animateCamera).toHaveBeenLastCalledWith({ heading: 135 }, { duration: 250 });
  await press('Show route overview');
  const overviewCalls = mockCamera.animateCamera.mock.calls.length;
  await act(async () => { headingCallback({ trueHeading: 170, magHeading: 160, accuracy: 3 }); });
  expect(mockCamera.animateCamera).toHaveBeenCalledTimes(overviewCalls);
  await press('Recenter navigation');
  expect(mockCamera.animateCamera).toHaveBeenCalledWith(expect.objectContaining({ heading: 170, zoom: 18 }), { duration: 500 });
  await emit(c, 100);
  expect(screen.getByText('Checking location')).toBeTruthy();
  expect(screen.getByTestId('maneuver-instruction').props.children).toBe('Turn left onto Garden Walk');
  await emit(b);
  expect(screen.getByTestId('maneuver-instruction').props.children).toBe('Turn left onto University Walk');
  expect(screen.getByTestId('navigation-minutes').props.children).toBe(4);
  await emit(c); await emit(d);
  expect(screen.getByText('You have arrived')).toBeTruthy();
  expect(screen.getByTestId('navigation-minutes').props.children).toBe(0);
  const arrivedCalls = mockCamera.animateCamera.mock.calls.length;
  await act(async () => { headingCallback({ trueHeading: 220, magHeading: 210, accuracy: 3 }); });
  expect(mockCamera.animateCamera).toHaveBeenCalledTimes(arrivedCalls);
  await press('Finish navigation');
  expect(screen.queryByTestId('navigation-overlay')).toBeNull();
  expect(screen.getByLabelText('Search campus places')).toBeTruthy();
  expect(screen.getByTestId('native-map').props.mapType).toBe('hybrid');
  const stoppedCalls = mockCamera.animateCamera.mock.calls.length;
  await act(async () => { headingCallback({ trueHeading: 270, magHeading: 260, accuracy: 3 }); });
  expect(mockCamera.animateCamera).toHaveBeenCalledTimes(stoppedCalls);
  share.mockRestore();
});

test('denying location after Go returns to preview instead of leaving a navigation overlay', async () => {
  await render(<HomeScreen />); await press('Select Rice Hall'); await press('Start here'); await press('Select The Rotunda'); await press('Get directions');
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'denied' } as never);
  await press('Go on Fastest');
  expect(screen.queryByTestId('navigation-overlay')).toBeNull();
  expect(screen.getByText(/Location permission is needed for live navigation/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Go on Fastest' })).toBeTruthy();
});

test('backgrounding active navigation returns to preview and freezes camera following', async () => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => { listeners.add(listener); return { remove: () => { listeners.delete(listener); } }; });
  await render(<HomeScreen />); await press('Select The Rotunda'); await press('Get directions'); await press('Go on Fastest');
  expect(screen.getByTestId('navigation-overlay')).toBeTruthy();
  await act(async () => { AppState.currentState = 'background'; listeners.forEach(listener => listener('background')); });
  expect(screen.queryByTestId('navigation-overlay')).toBeNull();
  expect(screen.getByText(/Navigation paused/)).toBeTruthy();
  await act(async () => { AppState.currentState = 'active'; listeners.forEach(listener => listener('active')); });
  const headingCallback = jest.mocked(Location.watchHeadingAsync).mock.calls.at(-1)![0];
  const count = mockCamera.animateCamera.mock.calls.length;
  await act(async () => { headingCallback({ trueHeading: 45, magHeading: 40, accuracy: 3 }); });
  expect(mockCamera.animateCamera).toHaveBeenCalledTimes(count);
  spy.mockRestore();
});

test("changing travel mode discards an in-flight route", async () => {
  let resolve!: (value: unknown) => void;
  jest.mocked(apiPost).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  await render(<HomeScreen />); await press("Select The Rotunda"); await press("Get directions");
  const signal = jest.mocked(apiPost).mock.calls[0]![2]!;
  await press("Bike");
  expect(signal.aborted).toBe(true);
  await act(async () => { resolve({ routes: [route] }); });
  expect(screen.queryByText("Route preview · Step 1/2")).toBeNull();
  expect(screen.getByRole("button", { name: "Bike", selected: true })).toBeTruthy();
  await press("Get directions");
  expect(apiPost).toHaveBeenLastCalledWith("/v1/route", expect.objectContaining({ mode: "bike" }), expect.any(AbortSignal));
});

test("updated campus closures invalidate displayed directions", async () => {
  const view = await render(<HomeScreen />); await press("Select The Rotunda"); await press("Get directions");
  mockClosures = { ...mockClosures, closures: [{ id: "closed", name: "Closed path", geometry: buildings[0]!.geometry, affectedModes: ["walk"], severity: "closed", startsAt: "2026-01-01", endsAt: "2027-01-01" }] };
  await view.rerender(<HomeScreen />);
  expect(screen.getByText(/Campus restrictions changed/)).toBeTruthy();
  expect(screen.queryByText("Route preview · Step 1/2")).toBeNull();
});

test("sheet expands with its handle and stays above the keyboard", async () => {
  const listeners: Record<string, (event: KeyboardEvent) => void> = {};
  const addListener = Keyboard.addListener.bind(Keyboard);
  const spy = jest.spyOn(Keyboard, "addListener").mockImplementation((name, callback) => { listeners[name] = callback; return addListener(name, callback); });
  await render(<HomeScreen />); await press("Expand place sheet");
  expect(screen.getByRole("button", { name: "Collapse place sheet" })).toBeTruthy();
  await fireEvent(screen.getByLabelText("Search campus places"), "focus");
  await act(async () => { listeners[Platform.OS === "ios" ? "keyboardWillChangeFrame" : "keyboardDidShow"]!({ endCoordinates: { screenY: 520 } } as KeyboardEvent); });
  expect(screen.getByLabelText("Search campus places")).toBeTruthy();
  for (const size of [568, 667, 844, 1024]) {
    const heights = sheetHeights(size, 47, 34, 300);
    expect(heights.collapsed).toBeLessThanOrEqual(heights.preview);
    expect(heights.preview).toBeLessThanOrEqual(heights.expanded);
    expect(heights.expanded + 300 + 47).toBeLessThanOrEqual(size);
  }
  spy.mockRestore();
});
