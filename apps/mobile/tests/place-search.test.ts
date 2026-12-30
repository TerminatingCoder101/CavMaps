import { act, renderHook } from "@testing-library/react-native";
import { apiGet } from "../src/lib/api";
import { usePlaceSearch } from "../src/hooks/usePlaceSearch";
import { buildings, rice, rotunda } from "./fixtures";

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
afterEach(() => { jest.useRealTimers(); });

test("late search responses cannot replace the latest query or reopen cleared results", async () => {
  let first!: (value: unknown) => void;
  jest.mocked(apiGet).mockImplementationOnce(() => new Promise(resolve => { first = resolve; })).mockResolvedValueOnce({ results: [rotunda] });
  const hook = await renderHook(({ query, enabled }: { query: string; enabled: boolean }) => usePlaceSearch(query, enabled, buildings), { initialProps: { query: "rice", enabled: true } });
  await act(async () => { jest.advanceTimersByTime(210); });
  const firstSignal = jest.mocked(apiGet).mock.calls[0]![1]!;
  await hook.rerender({ query: "rotunda", enabled: true });
  expect(firstSignal.aborted).toBe(true);
  await act(async () => { jest.advanceTimersByTime(210); });
  expect(hook.result.current.results).toEqual([rotunda]);
  await act(async () => { first({ results: [rice] }); });
  expect(hook.result.current.results).toEqual([rotunda]);
  await hook.rerender({ query: "", enabled: false });
  expect(hook.result.current.results).toEqual([]);
});

test("failed requests search cached names and abbreviations", async () => {
  jest.mocked(apiGet).mockRejectedValue(new Error("Offline"));
  const hook = await renderHook(() => usePlaceSearch("ROT", true, buildings));
  await act(async () => { jest.advanceTimersByTime(210); });
  expect(hook.result.current.cached).toBe(true);
  expect(hook.result.current.results.map(place => place.title)).toEqual(["The Rotunda"]);
  expect(hook.result.current.loading).toBe(false);
});
