import { __dirs as dirs, __files as disk } from 'expo-file-system';
import { __store as keychain } from 'expo-secure-store';

jest.mock('../beaconApi', () => ({ beaconApiAvailable: true, beaconRequest: jest.fn(async () => 0) }));
const mockClearCookies = jest.fn((cb: (cleared: boolean) => void) => cb(true));
jest.mock('react-native/Libraries/Network/RCTNetworking', () => ({
  __esModule: true,
  default: { clearCookies: (cb: (c: boolean) => void) => mockClearCookies(cb) },
}));

test('wipeAllData empties the keychain and the app folders, keeping undeliverable server deletions', async () => {
  const { wipeAllData } = require('../../debug/wipe') as typeof import('../../debug/wipe');
  keychain.set('analytics_install_id', 'id-1');
  keychain.set('edt_token', 't');
  disk.set('file:///document/bus-timetable.json', new Uint8Array([1]));
  dirs.add('file:///cache/updates');
  disk.set('file:///cache/updates/x.apk', new Uint8Array([1]));
  await expect(wipeAllData()).resolves.toBe(1); // the (mocked) server could not be reached
  expect([...disk.keys()]).toEqual([]);
  expect([...dirs]).toEqual([]);
  expect(mockClearCookies).toHaveBeenCalled();
  expect([...keychain.entries()].filter(([k]) => k !== 'storage_index')).toEqual([['analytics_pending_delete', '["id-1"]']]);
});
