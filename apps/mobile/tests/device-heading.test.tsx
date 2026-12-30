import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import * as Location from 'expo-location';
import { useDeviceHeading } from '../src/hooks/useDeviceHeading';

test('foreground sensors stop in the background, reject late fixes, and restart on return', async () => {
  AppState.currentState = 'active';
  let stateChange!: (value: AppStateStatus) => void;
  const stateListener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    stateChange = listener; return { remove: jest.fn() };
  });
  const removeHeading = jest.fn(), removePosition = jest.fn(), onPosition = jest.fn();
  jest.mocked(Location.watchHeadingAsync).mockResolvedValue({ remove: removeHeading });
  jest.mocked(Location.watchPositionAsync).mockResolvedValue({ remove: removePosition });
  const { result, unmount } = await renderHook(() => useDeviceHeading(true, onPosition));
  const oldHeading = jest.mocked(Location.watchHeadingAsync).mock.calls.at(-1)![0];
  const oldPosition = jest.mocked(Location.watchPositionAsync).mock.calls.at(-1)![1];
  await act(async () => { oldHeading({ trueHeading: 359, magHeading: 350, accuracy: 3 }); });
  expect(result.current).toBe(359);
  await act(async () => { stateChange('background'); });
  expect(removeHeading).toHaveBeenCalledTimes(1);
  expect(removePosition).toHaveBeenCalledTimes(1);
  expect(result.current).toBeNull();
  await act(async () => {
    oldHeading({ trueHeading: 90, magHeading: 80, accuracy: 3 });
    oldPosition({ coords: { latitude: 38.03, longitude: -78.51 } } as Location.LocationObject);
  });
  expect(result.current).toBeNull(); expect(onPosition).not.toHaveBeenCalled();
  const count = jest.mocked(Location.watchHeadingAsync).mock.calls.length;
  await act(async () => { stateChange('active'); });
  expect(Location.watchHeadingAsync).toHaveBeenCalledTimes(count + 1);
  await unmount();
  expect(removeHeading).toHaveBeenCalledTimes(2); expect(removePosition).toHaveBeenCalledTimes(2);
  stateListener.mockRestore();
});

test('heading subscription created after unmount is immediately removed', async () => {
  const stateListener = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let resolve!: (value: Location.LocationSubscription) => void;
  jest.mocked(Location.watchHeadingAsync).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const onPosition = jest.fn(), remove = jest.fn();
  const { unmount } = await renderHook(() => useDeviceHeading(true, onPosition));
  await unmount();
  await act(async () => { resolve({ remove }); });
  expect(remove).toHaveBeenCalledTimes(1);
  stateListener.mockRestore();
});
