// In-memory expo-notifications: jest-expo's automatic mock breaks setNotificationHandler (called at module
// level by src/lib/edtBackground.ts). Scheduled notifications are kept in `scheduled` for assertions.
export enum AndroidImportance {
  MIN = 1,
  LOW = 2,
  DEFAULT = 3,
  HIGH = 4,
  MAX = 5,
}

export type NotificationResponse = { notification: { request: { content: { data?: Record<string, unknown> } } } };

export const scheduled: unknown[] = [];

export const setNotificationHandler = jest.fn();
export const scheduleNotificationAsync = jest.fn(async (request: unknown) => {
  scheduled.push(request);
  return `notification-${scheduled.length}`;
});
export const setNotificationChannelAsync = jest.fn(async () => null);
export const getPermissionsAsync = jest.fn(async () => ({ granted: true, status: 'granted' }));
export const requestPermissionsAsync = jest.fn(async () => ({ granted: true, status: 'granted' }));
export const getLastNotificationResponseAsync = jest.fn(async (): Promise<NotificationResponse | null> => null);
export const clearLastNotificationResponseAsync = jest.fn(async () => {});
export const addNotificationResponseReceivedListener = jest.fn(() => ({ remove: jest.fn() }));
export const addNotificationReceivedListener = jest.fn(() => ({ remove: jest.fn() }));
export const addPushTokenListener = jest.fn(() => ({ remove: jest.fn() }));
/** An APNs-shaped token (hex); tests replace it with mockResolvedValueOnce. */
export const getDevicePushTokenAsync = jest.fn(async () => ({ type: 'ios', data: 'ab'.repeat(32) }));
