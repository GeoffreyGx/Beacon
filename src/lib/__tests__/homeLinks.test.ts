import { campusOfRoom, parseRoomLink, parseTimetableLink, roomLink, timetableLink } from '../homeLinks';

describe('timetable links', () => {
  it('round-trips the day and the time', () => {
    const link = timetableLink('2026-12-14', 14 * 60);
    expect(link.pathname).toBe('/perso');
    expect(parseTimetableLink(link.params)).toEqual({ open: link.params.open, day: '2026-12-14', minutes: 840 });
  });

  it('works without a time', () => {
    expect(parseTimetableLink(timetableLink('2026-12-14').params)).toMatchObject({ day: '2026-12-14', minutes: undefined });
  });

  it('gives every link a new open value, so opening the same one twice applies it again', () => {
    expect(timetableLink('2026-12-14').params.open).not.toBe(timetableLink('2026-12-14').params.open);
    expect(roomLink('A1').params.open).not.toBe(roomLink('A1').params.open);
  });

  it('ignores missing or malformed params', () => {
    expect(parseTimetableLink({})).toBeNull();
    expect(parseTimetableLink({ day: '2026-12-14' })).toBeNull();
    expect(parseTimetableLink({ day: 'tomorrow', open: 'x' })).toBeNull();
    expect(parseTimetableLink({ day: '2026-12-14', open: 'x', at: 'noon' })?.minutes).toBeUndefined();
    expect(parseTimetableLink({ day: '2026-12-14', open: 'x', at: '9999' })?.minutes).toBeUndefined();
    expect(parseTimetableLink({ day: ['2026-12-14'], open: ['x'], at: ['60'] })).toEqual({
      open: 'x',
      day: '2026-12-14',
      minutes: 60,
    });
  });
});

describe('room links', () => {
  it('round-trips the room code', () => {
    const link = roomLink('STAT9');
    expect(link.pathname).toBe('/salles');
    expect(parseRoomLink(link.params)).toEqual({ open: link.params.open, room: 'STAT9' });
    expect(parseRoomLink({ room: 'STAT9' })).toBeNull();
  });

  it("finds the room's campus", () => {
    const room = (code: string) => ({ code, name: code, searchString: code });
    const campuses = [
      { letter: 'CERI', names: [room('C1'), room('C2')] },
      { letter: 'Hannah Arendt', names: [room('H1')] },
    ];
    expect(campusOfRoom(campuses, 'H1')).toBe('Hannah Arendt');
    expect(campusOfRoom(campuses, 'C2')).toBe('CERI');
    expect(campusOfRoom(campuses, 'gone')).toBeUndefined();
  });
});
