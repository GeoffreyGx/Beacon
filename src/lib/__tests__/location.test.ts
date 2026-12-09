import * as Location from 'expo-location';
import { currentPosition, requestPosition } from '../location';

jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));
const loc = Location as jest.Mocked<typeof Location>;
const fix = (latitude: number, longitude: number) => ({ coords: { latitude, longitude } }) as Location.LocationObject;

test('uses a recent fix when there is one, else asks for a fresh one', async () => {
  loc.getLastKnownPositionAsync.mockResolvedValueOnce(fix(43.95, 4.81));
  await expect(currentPosition()).resolves.toEqual([43.95, 4.81]);
  expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
  loc.getLastKnownPositionAsync.mockResolvedValueOnce(null);
  loc.getCurrentPositionAsync.mockResolvedValueOnce(fix(43.91, 4.89));
  await expect(currentPosition()).resolves.toEqual([43.91, 4.89]);
});

test('requestPosition asks for the permission and gives up when refused', async () => {
  loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({ granted: false } as Location.LocationPermissionResponse);
  await expect(requestPosition()).resolves.toBeNull();
  expect(loc.getLastKnownPositionAsync).not.toHaveBeenCalled();
  loc.requestForegroundPermissionsAsync.mockResolvedValueOnce({ granted: true } as Location.LocationPermissionResponse);
  loc.getLastKnownPositionAsync.mockResolvedValueOnce(fix(43.95, 4.81));
  await expect(requestPosition()).resolves.toEqual([43.95, 4.81]);
});
