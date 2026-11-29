import { mockFetch } from '../../../tests/helpers';
import { decodeFeed, fetchRealtime } from '../gtfsRt';

// ---- A tiny protobuf encoder, to build feeds in the GTFS-Realtime wire format ----
type Field =
  [number, 'varint', number] | [number, 'bytes', Uint8Array] | [number, 'string', string] | [number, 'fixed32' | 'fixed64'];
const varint = (n: number) => {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
};
function msg(...fields: Field[]): Uint8Array {
  const out: number[] = [];
  for (const f of fields) {
    const [no, kind] = f;
    if (kind === 'varint') out.push(...varint(no * 8), ...varint(f[2] as number));
    else if (kind === 'fixed32') out.push(...varint(no * 8 + 5), 0, 0, 0, 0);
    else if (kind === 'fixed64') out.push(...varint(no * 8 + 1), 0, 0, 0, 0, 0, 0, 0, 0);
    else {
      const bytes = kind === 'string' ? new TextEncoder().encode(f[2] as string) : (f[2] as Uint8Array);
      out.push(...varint(no * 8 + 2), ...varint(bytes.length), ...bytes);
    }
  }
  return Uint8Array.from(out);
}
const stopTime = (stopId: string, opts: { arrival?: number; departure?: number; skipped?: boolean }) =>
  msg(
    [4, 'string', stopId],
    ...(opts.arrival ? [[2, 'bytes', msg([2, 'varint', opts.arrival])] as Field] : []),
    ...(opts.departure ? [[3, 'bytes', msg([1, 'varint', 30], [2, 'varint', opts.departure])] as Field] : []),
    ...(opts.skipped ? [[5, 'varint', 1] as Field] : []),
  );
const entity = (tripId: string, stops: Uint8Array[], canceled = false) =>
  msg(
    [1, 'string', `entity-${tripId}`],
    [
      3,
      'bytes',
      msg(
        [1, 'bytes', msg([1, 'string', tripId], [4, 'varint', canceled ? 3 : 0])],
        ...stops.map((s) => [2, 'bytes', s] as Field),
      ),
    ],
  );

const T = 1_795_000_000; // seconds, past 2^31 ms once multiplied: checks the 32-bit-safe varint

describe('decodeFeed', () => {
  it('reads the timestamp, trips and stop times (departure first, else arrival)', () => {
    const feed = msg(
      [1, 'bytes', msg([1, 'string', '2.0'], [3, 'varint', T])],
      [
        2,
        'bytes',
        entity('trip-1', [stopTime('S1', { arrival: T + 60, departure: T + 90 }), stopTime('S2', { arrival: T + 300 })]),
      ],
      [2, 'bytes', entity('trip-2', [stopTime('S3', { departure: T + 10, skipped: true })], true)],
    );
    const { timestamp, trips } = decodeFeed(feed);
    expect(timestamp).toBe(T * 1000);
    expect(trips.get('trip-1')).toEqual({
      canceled: false,
      stops: new Map([
        ['S1', (T + 90) * 1000],
        ['S2', (T + 300) * 1000],
      ]),
    });
    expect(trips.get('trip-2')).toEqual({ canceled: true, stops: new Map([['S3', null]]) });
  });

  it('skips the fields it does not use (all wire types)', () => {
    const feed = msg(
      [5, 'fixed32'],
      [6, 'fixed64'],
      [7, 'varint', 99],
      [8, 'string', 'extension'],
      [1, 'bytes', msg([3, 'varint', T])],
    );
    expect(decodeFeed(feed)).toEqual({ timestamp: T * 1000, trips: new Map() });
  });

  it('ignores trips without an id and stops without a stop id', () => {
    const feed = msg(
      [2, 'bytes', entity('', [stopTime('S1', { arrival: T })])],
      [2, 'bytes', entity('t', [msg([2, 'bytes', msg([2, 'varint', T])])])],
    );
    expect([...decodeFeed(feed).trips]).toEqual([['t', { canceled: false, stops: new Map() }]]);
  });

  it('throws on a truncated or corrupt feed instead of looping', () => {
    const feed = msg([2, 'bytes', entity('trip-1', [stopTime('S1', { arrival: T })])]);
    expect(() => decodeFeed(feed.subarray(0, feed.length - 3))).toThrow('truncated');
    expect(() => decodeFeed(Uint8Array.from([0x08, 0xff]))).toThrow('truncated');
    expect(() => decodeFeed(Uint8Array.from([0x0b]))).toThrow('unsupported wire type');
    expect(() => decodeFeed(Uint8Array.from([0x08, ...new Array(11).fill(0xff)]))).toThrow('invalid varint');
  });

  it('decodes an empty feed', () => {
    expect(decodeFeed(new Uint8Array())).toEqual({ timestamp: 0, trips: new Map() });
  });
});

test('fetchRealtime downloads and decodes the ORIZO feed', async () => {
  const fetch = mockFetch(() => new Response(msg([1, 'bytes', msg([3, 'varint', T])]) as Uint8Array<ArrayBuffer>));
  await expect(fetchRealtime()).resolves.toEqual({ timestamp: T * 1000, trips: new Map() });
  expect(fetch.mock.calls[0][0]).toContain('provider=ORIZO');
  mockFetch(() => new Response('', { status: 503 }));
  await expect(fetchRealtime()).rejects.toThrow('503');
});
