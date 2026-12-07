import { icsTime, isIcs, parseIcs, toIcs } from '../ics';
import type { RoomEvent } from '../edt-core';
import { parisParts } from '../time';

// Shaped like the real export (HYPERPLANNING): LF endings, lines folded at 75 characters, `\n` and `\,`
// escapes, a public holiday as an all-day event. Names are fictional.
const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID;LANGUAGE=fr:Copyright Index-Education - HYPERPLANNING 2026',
  'METHOD:PUBLISH',
  'X-CALSTART:20260629T000000Z',
  'X-CALEND:20270124T000000Z',
  'X-WR-CALNAME;LANGUAGE=fr:HYP - <L1 INFORMATIQUE> <TD> 6-L1IN-P2-G1 MI - I 1 (+CMI) - du 29 juin 2026 au 24 janvier 2027',
  'X-WR-CALDESC;LANGUAGE=fr:Emploi du temps de <L1 INFORMATIQUE> <TD> 6-L1IN-P2-G1 MI - I 1 (+CMI)',
  ' généré par le logiciel HP (©INDEX ÉDUCATION) le 06 déc. 2026',
  'BEGIN:VEVENT',
  'CATEGORIES:HYPERPLANNING',
  'DTSTAMP:20261206T133358Z',
  'LAST-MODIFIED:20260819T065908Z',
  'UID:Cours-47615-23-MI_-_I_1_(+CMI)-Index-Education',
  'DTSTART:20261201T120000Z',
  'DTEND:20261201T150000Z',
  'SUMMARY;LANGUAGE=fr:BASES DE LA PROGRAMMATION\\, SU - LOVELACE Ada - MI ',
  ' - I 1 (+CMI) - TD',
  'LOCATION;LANGUAGE=fr:S6 = C 022',
  'DESCRIPTION;LANGUAGE=fr:Matière : BASES DE LA PROGRAMMATION\\, SU\\nEnseignan',
  ' te : LOVELACE Ada\\nTD : MI - I 1 (+CMI)\\nSalle : S6 = C 022\\nType : TD\\',
  ' n',
  'X-ALT-DESC;FMTTYPE=text/html:Matière : BASES DE LA PROGRAMMATION\\, SU<br/>',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'CATEGORIES:HYPERPLANNING',
  'DTSTAMP:20261206T140009Z',
  'UID:Ferie-65-MI_-_I_1_(+CMI)-Index-Education',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261226',
  'SUMMARY;LANGUAGE=fr:Férié',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\n');

/** The same class as the JSON API returns it. */
const JSON_TITLE =
  'Matière : BASES DE LA PROGRAMMATION, SU\nEnseignante : LOVELACE Ada\nTD : MI - I 1 (+CMI)\nSalle : S6 = C 022\nType : TD\n';

describe('parseIcs', () => {
  it('reads the header and the classes like the JSON API', () => {
    const cal = parseIcs(FEED);
    expect(cal.name).toBe('<L1 INFORMATIQUE> <TD> 6-L1IN-P2-G1 MI - I 1 (+CMI)');
    expect(cal.validFrom).toBe(Date.UTC(2026, 5, 29));
    expect(cal.validUntil).toBe(Date.UTC(2027, 0, 24));
    expect(cal.events[0]).toEqual({
      start: '2026-12-01T12:00:00+00:00',
      end: '2026-12-01T15:00:00+00:00',
      title: JSON_TITLE,
      type: 'TD',
      code: null,
      memo: null,
      favori: '',
    });
  });

  it('turns all-day holidays into a "Férié" event at Paris midnight', () => {
    const holiday = parseIcs(FEED).events[1];
    expect(holiday.title).toBe('Férié\n');
    expect(parisParts(new Date(holiday.start))).toEqual({ day: '2026-12-25', minutes: 0 });
    expect(parisParts(new Date(holiday.end))).toEqual({ day: '2026-12-26', minutes: 0 });
  });

  it('accepts CRLF line endings and a BOM', () => {
    const cal = parseIcs(`﻿${FEED.replace(/\n/g, '\r\n')}`);
    expect(cal.events.map((e) => e.title)).toEqual([JSON_TITLE, 'Férié\n']);
  });

  it('rejects what is not iCalendar (an error page)', () => {
    expect(isIcs('<html><title>404 Not Found</title></html>')).toBe(false);
    expect(() => parseIcs('<html></html>')).toThrow('Not an iCalendar file');
  });

  it('skips events with malformed dates', () => {
    const broken = FEED.replace('DTSTART:20261201T120000Z', 'DTSTART:bientôt');
    expect(parseIcs(broken).events).toHaveLength(1);
  });
});

describe('icsTime', () => {
  it('reads UTC, Paris local times and dates (DST-safe)', () => {
    expect(icsTime('20261201T120000Z')).toBe(Date.UTC(2026, 11, 1, 12));
    // Floating times are Paris time: UTC+1 in winter, UTC+2 in summer.
    expect(icsTime('20261201T083000')).toBe(Date.UTC(2026, 11, 1, 7, 30));
    expect(icsTime('20260701T083000')).toBe(Date.UTC(2026, 6, 1, 6, 30));
    expect(icsTime('20260701')).toBe(Date.UTC(2026, 5, 30, 22));
    expect(icsTime('tomorrow')).toBeNull();
  });
});

describe('toIcs', () => {
  const event = (start: string, title: string, type = 'CM'): RoomEvent => ({
    start,
    end: new Date(new Date(start).getTime() + 3_600_000).toISOString(),
    title,
    type,
    code: null,
    memo: null,
    favori: 'x',
  });

  it('round-trips through parseIcs, without the cancelled classes', () => {
    const long = `Matière : ${'Très long intitulé, avec des virgules; et un point-virgule '.repeat(3)}\nType : CM\n`;
    const events = [event('2026-12-01T08:00:00.000Z', long), event('2026-12-02T08:00:00.000Z', 'Matière : X\n', 'Annulation')];
    const text = toIcs({ name: 'L3 Info', validFrom: 0, validUntil: Date.UTC(2027, 0, 1), events });
    expect(text.split('\n').every((l) => l.length <= 75)).toBe(true);
    const cal = parseIcs(text);
    expect(cal.name).toBe('L3 Info');
    expect(cal.validUntil).toBe(Date.UTC(2027, 0, 1));
    expect(cal.events).toHaveLength(1);
    expect(cal.events[0].title).toBe(long);
    expect(new Date(cal.events[0].start).getTime()).toBe(Date.UTC(2026, 11, 1, 8));
  });
});
