import * as Notifications from 'expo-notifications';
import { adjustReminder } from '../src/lib/busReminder';

const now = Date.parse('2026-10-02T16:00:00Z');
const item = {
  identifier: 'original', stopId: 'a', routeId: 'gold', vehicle: '1',
  route: 'Gold', stop: 'First', minutes: 5, at: now + 300000, label: '', detail: '',
};
function feed(minutes: number) {
  return { status: 'live' as const, checkedAt: new Date(now).toISOString(),
    arrivals: [{ stopId: 'a', routeId: 'gold', vehicleId: '1', arriving: false,
      arrivesAt: new Date(now + minutes * 60000).toISOString() }] };
}
beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Date, 'now').mockReturnValue(now); });
afterEach(() => jest.restoreAllMocks());

test.each([8, 14])('keeps the lead time when the ETA shifts to %i minutes', async minutes => {
  await adjustReminder(item, feed(minutes));
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
    identifier: 'original', trigger: expect.objectContaining({ date: new Date(now + (minutes - 5) * 60000) }),
  }));
});

test('alerts immediately if an earlier prediction crosses the reminder threshold', async () => {
  await adjustReminder(item, feed(3));
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('original');
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
    trigger: { channelId: 'bus-arrivals' },
  }));
});

test('ignores stale, unchanged, unrelated and already fired reminders', async () => {
  await adjustReminder(item, { ...feed(15), status: 'stale' });
  await adjustReminder(item, feed(10));
  await adjustReminder({ ...item, vehicle: '2' }, feed(15));
  await adjustReminder({ ...item, at: now }, feed(15));
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(Notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
});
