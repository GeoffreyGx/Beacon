// Android in its own file: a fresh module's Platform override doesn't survive an iOS load in the same file.
import { freshModule, json, mockFetch } from '../../../tests/helpers';

const HASH = `def50200${'a'.repeat(64)}`;
const FCM_TOKEN = 'fcm:token-0123456789abcdefghijklmnop';

it('subscribes with the FCM token and no APNs fields on Android', async () => {
  const m = freshModule(
    () => {
      jest.doMock('../beaconApi', () => ({
        beaconApiAvailable: true,
        beaconRequest: async (path: string, init: RequestInit, o: { read?: (r: Response) => Promise<unknown> } = {}) => {
          const res = await fetch(`https://beacon.test${path}`, init);
          return o.read ? o.read(res) : res;
        },
      }));
      return {
        push: require('../edtPush') as typeof import('../edtPush'),
        watch: require('../edtWatch') as typeof import('../edtWatch'),
        notifications: require('expo-notifications') as typeof import('../../../tests/mocks/expo-notifications'),
      };
    },
    { platform: 'android' },
  );
  await m.watch.offerWatchLink(-1, HASH);
  m.notifications.getDevicePushTokenAsync.mockResolvedValueOnce({ type: 'android', data: FCM_TOKEN });
  const fetch = mockFetch(() =>
    json({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', secret: 's'.repeat(43), status: 'active' }, { status: 201 }),
  );
  await m.push.subscribePush();
  const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body)) as Record<string, unknown>;
  expect(sent).toMatchObject({ platform: 'android', pushToken: FCM_TOKEN, hash: HASH });
  expect(sent).not.toHaveProperty('apnsEnv');
  expect(sent).not.toHaveProperty('bundleId');
});
