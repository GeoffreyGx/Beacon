// ICS export of a timetable (edt-api `exportAgenda/tdoption/<hash>`, HYPERPLANNING), read into the same
// `RoomEvent`s as the JSON API, so the two can be compared (edtDiff.ts). Pure, no React Native imports:
// the Beacon server uses a copy of the parsing rules.
//
// What the export looks like (checked on a real feed):
// - header: `X-WR-CALNAME:HYP - <L1 INFORMATIQUE> <TD> 6-L1IN-P2-G1 … - du 29 juin 2026 au 24 janvier 2027`,
//   validity period in `X-CALSTART` / `X-CALEND` (`20270124T000000Z`);
// - classes: `DTSTART` / `DTEND` in UTC, `DESCRIPTION` = the JSON API's `title`, byte for byte
//   ("Matière : …\nEnseignant : …\nType : TD\n"), with `\n` and `\,` escapes and lines folded at 75 characters;
// - public holidays: all-day `DTSTART;VALUE=DATE:20260714`, `SUMMARY:Férié`, no `DESCRIPTION`;
// - cancelled classes are simply absent (the JSON keeps them, with type "Annulation").
import type { RoomEvent } from './edt-core';
import { parisEpoch } from './time';

export type IcsCalendar = {
  /** Timetable name ("<L1 INFORMATIQUE> <TD> 6-L1IN-P2-G1 …"), null when absent. */
  name: string | null;
  /** Validity period (epoch ms), null when absent. */
  validFrom: number | null;
  validUntil: number | null;
  events: RoomEvent[];
};

/** Whether `text` looks like an iCalendar file (an error page doesn't). */
export const isIcs = (text: string) => /^\uFEFF?BEGIN:VCALENDAR\r?$/m.test(text.slice(0, 200));

/** Joins folded lines (a line starting with a space or a tab continues the previous one). */
const unfold = (text: string) => text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);

const unescape = (value: string) => value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));

const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

/** "NAME;PARAM=X:value" → { name, params, value } (the value may contain colons). */
function contentLine(line: string) {
  const colon = line.indexOf(':');
  if (colon < 0) return null;
  const [name, ...params] = line.slice(0, colon).split(';');
  return { name: name.toUpperCase(), params: params.map((p) => p.toUpperCase()), value: line.slice(colon + 1) };
}

/**
 * iCalendar date or date-time → epoch ms. `…Z` is UTC; a date (`VALUE=DATE`) is Paris midnight; a local
 * time without `Z` is read as Paris time (the university's), whatever its TZID says. Null if malformed.
 */
export function icsTime(value: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (z) return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  return parisEpoch(`${y}-${mo}-${d}`, h ? +h * 60 + +mi : 0) + (s ? +s * 1000 : 0);
}

const isoUtc = (ms: number) => new Date(ms).toISOString().replace('.000Z', '+00:00');
const icsUtc = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** "HYP - <L1 INFORMATIQUE> <TD> G1 - du 29 juin 2026 au 24 janvier 2027" → "<L1 INFORMATIQUE> <TD> G1". */
const calendarName = (value: string) =>
  value
    .replace(/^HYP - /, '')
    .replace(/ - du .* au .*$/, '')
    .trim() || null;

/** Reads an export. Events without valid dates are skipped; throws if `text` isn't iCalendar. */
export function parseIcs(text: string): IcsCalendar {
  if (!isIcs(text)) throw new Error('Not an iCalendar file');
  const cal: IcsCalendar = { name: null, validFrom: null, validUntil: null, events: [] };
  let props: Map<string, { params: string[]; value: string }> | null = null;

  for (const raw of unfold(text)) {
    const line = contentLine(raw);
    if (!line) continue;
    if (line.name === 'BEGIN' && line.value === 'VEVENT') props = new Map();
    else if (line.name === 'END' && line.value === 'VEVENT' && props) {
      const event = toEvent(props);
      if (event) cal.events.push(event);
      props = null;
    } else if (props) props.set(line.name, line);
    else if (line.name === 'X-WR-CALNAME') cal.name = calendarName(unescape(line.value));
    else if (line.name === 'X-CALSTART') cal.validFrom = icsTime(line.value);
    else if (line.name === 'X-CALEND') cal.validUntil = icsTime(line.value);
  }
  return cal;
}

function toEvent(props: Map<string, { params: string[]; value: string }>): RoomEvent | null {
  const start = icsTime(props.get('DTSTART')?.value ?? '');
  const end = icsTime(props.get('DTEND')?.value ?? '') ?? start;
  if (start === null || end === null) return null;
  const description = props.get('DESCRIPTION');
  // Holidays have no description: their summary ("Férié") becomes the title, like in the JSON API.
  const title = description ? unescape(description.value) : `${unescape(props.get('SUMMARY')?.value ?? '')}\n`;
  return {
    start: isoUtc(start),
    end: isoUtc(end),
    title,
    type: /^Type : (.*)$/m.exec(title)?.[1]?.trim() ?? '',
    code: null,
    memo: null,
    favori: '',
  };
}

/**
 * The reverse, for the demo mode and the tests: an export in the university's format (UTC times,
 * folded lines). Cancelled events are left out, like in the real export.
 */
export function toIcs(cal: { name: string; validFrom: number; validUntil: number; events: RoomEvent[] }): string {
  const fold = (line: string) => line.match(/.{1,74}/gu)?.join('\n ') ?? line;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID;LANGUAGE=fr:Beacon',
    'METHOD:PUBLISH',
    `X-CALSTART:${icsUtc(new Date(cal.validFrom).toISOString())}`,
    `X-CALEND:${icsUtc(new Date(cal.validUntil).toISOString())}`,
    `X-WR-CALNAME;LANGUAGE=fr:HYP - ${escape(cal.name)} - du … au …`,
  ];
  cal.events
    .filter((e) => e.type !== 'Annulation')
    .forEach((e, i) => {
      lines.push('BEGIN:VEVENT', 'CATEGORIES:HYPERPLANNING', `UID:Cours-${i}-Beacon`);
      lines.push(`DTSTART:${icsUtc(e.start)}`, `DTEND:${icsUtc(e.end)}`);
      lines.push(`SUMMARY;LANGUAGE=fr:${escape(e.title.split('\n')[0] ?? '')}`);
      lines.push(`DESCRIPTION;LANGUAGE=fr:${escape(e.title)}`, 'END:VEVENT');
    });
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\n') + '\n';
}
