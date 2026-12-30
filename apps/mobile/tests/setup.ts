import { Animated, AppState, Dimensions } from "react-native";

beforeEach(() => {
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }));
});

Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 }, screen: { width: 390, height: 844, scale: 3, fontScale: 1 } });
// Native rendering is mocked; finish springs synchronously so assertions never
// race animation frames outside React's act boundary.
jest.spyOn(Animated, "spring").mockImplementation((value, config) => ({
  start: callback => {
    if (typeof config.toValue === "number" && value instanceof Animated.Value) value.setValue(config.toValue);
    callback?.({ finished: true });
  },
  stop: () => {}, reset: () => {},
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock("@expo/vector-icons/Ionicons", () => "Icon");
jest.mock("expo-blur", () => ({ BlurView: "BlurView" }));
jest.mock('expo-notifications', () => ({
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  SchedulableTriggerInputTypes: { DATE: 'date' },
  AndroidImportance: { HIGH: 4 },
}));
jest.mock("expo-location", () => ({
  Accuracy: { Balanced: 3, High: 4 },
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  watchPositionAsync: jest.fn().mockResolvedValue({ remove: jest.fn() }),
  watchHeadingAsync: jest.fn().mockResolvedValue({ remove: jest.fn() }),
}));
jest.mock("../src/lib/api", () => ({ API_URL: "https://api.example.invalid", apiRequest: jest.fn(), apiGet: jest.fn(), apiPost: jest.fn() }));
jest.mock("react-native-maps", () => {
  const React = require("react");
  const { View } = require("react-native");
  const camera = {
    animateToRegion: jest.fn(), animateCamera: jest.fn(), fitToCoordinates: jest.fn(),
    getCamera: jest.fn().mockResolvedValue({ heading: 0, pitch: 0 }),
  };
  return {
    __esModule: true,
    default: React.forwardRef((props: object, ref: unknown) => {
      React.useImperativeHandle(ref, () => camera);
      return React.createElement(View, { ...props, testID: "native-map" });
    }),
    Marker: "Marker", Polygon: "Polygon", Polyline: "Polyline", PROVIDER_DEFAULT: undefined,
    mockCamera: camera,
  };
});
