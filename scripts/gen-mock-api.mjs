// Generates the mock API (tests/mock-api/): a Mockoon environment that stands in for the university and Izly
// services in development builds, and its OpenAPI description. Run `npm run mock:build` after editing.
//
//   tests/mock-api/beacon.mockoon.json   → open in Mockoon (desktop) or `npm run mock:api` (Mockoon CLI)
//   tests/mock-api/openapi.yaml          → the same endpoints as an OpenAPI 3.1 document
//
// Each real host is served under its own prefix, the path being kept as is (src/lib/mockApi.ts does the
// same mapping in the app):
//   https://edt-api.univ-avignon.fr/api/salles   → <mock>/edt-api/api/salles
//   https://cas.univ-avignon.fr/cas/login        → <mock>/cas/cas/login
//   https://backend-mobile.univ-avignon.fr/…     → <mock>/backend-mobile/…
//   https://mon-espace.izly.fr/Home/Logon        → <mock>/izly/Home/Logon
//
// Dates are Mockoon templates relative to the moment of the request (this week's Monday, today…), in the
// time zone of the machine running the mock: run it in Europe/Paris (`npm run mock:api` does).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mockoon from '@mockoon/commons';
import YAML from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'tests', 'mock-api');
const PORT = 3001;

/** Host → mock prefix. Keep in sync with MOCK_PREFIXES in src/lib/mockApi.ts (checked by its tests). */
export const PREFIXES = {
  'edt-api.univ-avignon.fr': 'edt-api',
  'cas.univ-avignon.fr': 'cas',
  'backend-mobile.univ-avignon.fr': 'backend-mobile',
  'mon-espace.izly.fr': 'izly',
};

// ---- Test accounts --------------------------------------------------------------------------------

/** CAS: any username / password works, except this password (→ "wrong credentials"). */
const CAS_WRONG_PASSWORD = 'wrong';
/** Izly: any identifier and 6-digit code works, except this code (→ "wrong code"). */
const IZLY_WRONG_CODE = '000000';

// ---- Template helpers (Mockoon / Handlebars) ------------------------------------------------------

/** Days from this week's Monday (ISO week; on Sunday, the Monday 6 days before). */
const fromMonday = (days) => `(add ${days} (subtract 1 (dateFormat (now) 'i')))`;
/** Template of a date shifted by `days` (a number or a sub-expression), formatted with `format`. */
const shifted = (days, format) => `{{dateTimeShift date=(now) days=${days} format='${format}'}}`;
/** ISO date-time "YYYY-MM-DDTHH:MM:00+01:00" at `time` on the day `days` away (Monday-based or from today). */
const isoAt = (days, time) => `${shifted(days, 'yyyy-MM-dd')}T${time}:00${shifted(days, 'xxx')}`;
/** Izly's "DD/MM/YYYY HH:MM" at `time`, `days` from today. */
const izlyAt = (days, time) => `${shifted(days, 'dd/MM/yyyy')} ${time}`;

const html = (title, body) =>
  `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body { font-family: -apple-system, system-ui, sans-serif; margin: 0; padding: 24px; background: #f1f5f9; color: #0f172a; }
.mock { background: #fde68a; color: #78350f; padding: 8px 12px; border-radius: 8px; font-size: 14px; margin-bottom: 20px; }
form { display: flex; flex-direction: column; gap: 12px; max-width: 360px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 14px; font-weight: 600; }
input[type=text], input[type=password] { font-size: 17px; padding: 10px; border: 1px solid #94a3b8; border-radius: 8px; }
button { font-size: 17px; padding: 12px; border: 0; border-radius: 8px; background: #475569; color: #fff; }
.error { color: #b91c1c; font-weight: 600; }
</style>
</head>
<body>
<div class="mock">Beacon mock API — test data, not a real service.</div>
${body}
</body>
</html>
`;

// ---- Data -----------------------------------------------------------------------------------------

const CAMPUSES = [
  { letter: 'CERI', rooms: ['Amphi Ada Lovelace', 'S1', 'S2', 'Salle TP 1', 'Salle TP 2'] },
  { letter: 'Centre-ville', rooms: ['Amphi AT03', 'Salle 2E07', 'Salle 0W05'] },
  { letter: 'IUT', rooms: ['Amphi IUT', 'Salle B101'] },
  { letter: 'Agrosciences', rooms: ['Amphi Agro', 'Salle A12'] },
];
const roomCode = (name) => `MOCK-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`;
const SALLES = CAMPUSES.map((c) => ({
  letter: c.letter,
  names: c.rooms.map((name) => ({ name, code: roomCode(name), searchString: name.toLowerCase() })),
}));
const ALL_ROOMS = SALLES.flatMap((c) => c.names);

const FAVORIS = [
  {
    id: 1,
    name: 'L3 Informatique – Groupe 1 (mock)',
    defaut: true,
    saPromo: false,
    createdAt: { date: '2026-09-01 08:00:00.000000', timezone: 'Europe/Paris' },
  },
  {
    id: 2,
    name: 'M1 Intelligence artificielle (mock)',
    defaut: false,
    saPromo: true,
    createdAt: { date: '2026-09-15 10:00:00.000000', timezone: 'Europe/Paris' },
  },
];

const title = ({ subject, teacher, group, room, type }) =>
  [
    `Matière : ${subject}`,
    teacher && `Enseignant : ${teacher}`,
    group && `TD : ${group}`,
    'Promotion : L3 INFORMATIQUE (mock)',
    room && `Salle : ${room}`,
    type && `Type : ${type}`,
  ]
    .filter(Boolean)
    .join('\n') + '\n';

const event = (days, start, end, fields, extra = {}) => ({
  start: isoAt(days, start),
  end: isoAt(days, end),
  title: title(fields),
  type: fields.type ?? '',
  code: null,
  memo: null,
  favori: '',
  ...extra,
});

/** A week of classes (weekday 0 = Monday), with variations from one week to the next. */
function personalWeek(week, favori) {
  const d = (weekday) => fromMonday(week * 7 + weekday);
  const ai = favori === 2;
  const events = [
    // Monday
    event(d(0), '08:30', '10:00', {
      subject: ai ? 'Apprentissage automatique' : 'Algorithmique avancée',
      teacher: 'Ada Lovelace',
      room: 'Amphi Ada Lovelace',
      type: 'CM',
    }),
    event(d(0), '10:15', '12:15', { subject: 'Bases de données', teacher: 'Edgar Codd', group: 'G1', room: 'S2', type: 'TD' }),
    event(d(0), '14:00', '16:00', {
      subject: 'Programmation web',
      teacher: 'Tim Berners-Lee',
      group: 'G1',
      room: 'Salle TP 1',
      type: 'TP',
    }),
    // Tuesday: morning at CERI, afternoon in Centre-ville (travel slot in between)
    event(d(1), '09:00', '12:00', {
      subject: 'Systèmes et réseaux',
      teacher: 'Radia Perlman',
      group: 'G1',
      room: 'Salle TP 2',
      type: 'TP',
    }),
    { ...event(d(1), '12:15', '13:15', { subject: '' }), title: 'Temps de déplacement\n', type: '' },
    event(d(1), '14:00', '16:00', { subject: 'Droit du numérique', teacher: 'Olympe de Gouges', room: 'Amphi AT03', type: 'CM' }),
    // Wednesday: exam in the morning
    event(d(2), '08:30', '10:30', {
      subject: ai ? 'Apprentissage automatique' : 'Algorithmique avancée',
      teacher: 'Ada Lovelace',
      room: 'Amphi Ada Lovelace',
      type: 'Evaluation',
    }),
    // Thursday
    event(d(3), '10:15', '12:15', { subject: 'Anglais', teacher: 'Jane Austen', group: 'G1', room: 'S1', type: 'TD' }),
    event(d(3), '13:30', '15:30', {
      subject: 'Génie logiciel',
      teacher: 'Margaret Hamilton',
      room: 'Amphi Ada Lovelace',
      type: week === 1 ? 'Annulation' : 'CM',
    }),
    // Friday
    event(d(4), '08:30', '10:00', {
      subject: 'Intelligence artificielle',
      teacher: 'Alan Turing',
      room: 'Amphi Ada Lovelace',
      type: 'CM',
    }),
    event(d(4), '10:15', '12:15', {
      subject: 'Intelligence artificielle',
      teacher: 'Alan Turing',
      group: 'G1',
      room: 'S2',
      type: 'TD',
    }),
  ];
  if (week !== 2) return events;
  // A public holiday on Thursday in two weeks: marker only, no classes that day.
  return [
    ...events.filter((e) => !e.start.includes(fromMonday(week * 7 + 3))),
    {
      ...event(d(3), '00:00', '00:00', { subject: '' }),
      end: isoAt(d(4), '00:00'),
      title: 'Férié : jour férié (mock)\n',
      type: '',
    },
  ];
}
const personalEvents = (favori) => [-1, 0, 1, 2].flatMap((w) => personalWeek(w, favori));

/**
 * Key of a mock timetable's ICS export (`hashUrl` of events_perso / events_favori). The real ones are long hex
 * strings starting with `def50200` and change on every request; the mock's are fixed.
 */
const hashUrl = (favori) => `def50200mock${String(favori).padStart(24, '0')}`;

/** Same Paris time as `isoAt`, as an iCalendar local time ("20261201T083000", read as Paris time by the app). */
const icsAt = (iso) => iso.replace("'yyyy-MM-dd'", "'yyyyMMdd'").replace(/T(\d\d):(\d\d):00\{\{.*\}\}$/, 'T$1$200');
const icsText = (text) => text.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/;/g, '\\;').replace(/\n/g, '\\n');
const isHoliday = (e) => e.title.startsWith('Férié');

/**
 * ICS export of a mock timetable, in the university's format (see src/lib/ics.ts): validity period in
 * X-CALSTART / X-CALEND, classes (travel slots included) with DESCRIPTION = the JSON title, holidays as
 * all-day "Férié" events, no cancelled classes.
 */
function icsExport(favori) {
  const name = FAVORIS.find((f) => f.id === favori)?.name ?? 'Mock';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID;LANGUAGE=fr:Copyright Index-Education - HYPERPLANNING (mock)',
    'METHOD:PUBLISH',
    `X-CALSTART:${shifted(-60, 'yyyyMMdd')}T000000Z`,
    `X-CALEND:${shifted(120, 'yyyyMMdd')}T000000Z`,
    `X-WR-CALNAME;LANGUAGE=fr:HYP - <${icsText(name)}> - du … au …`,
  ];
  personalEvents(favori)
    .filter((e) => e.type !== 'Annulation')
    .forEach((e, i) => {
      lines.push('BEGIN:VEVENT', 'CATEGORIES:HYPERPLANNING');
      if (isHoliday(e)) {
        lines.push(
          `UID:Ferie-${i}-mock`,
          `DTSTART;VALUE=DATE:${icsAt(e.start).slice(0, -7)}`,
          `DTEND;VALUE=DATE:${icsAt(e.end).slice(0, -7)}`,
        );
        lines.push('SUMMARY;LANGUAGE=fr:Férié');
      } else {
        lines.push(`UID:Cours-${i}-mock`, `DTSTART:${icsAt(e.start)}`, `DTEND:${icsAt(e.end)}`);
        lines.push(`SUMMARY;LANGUAGE=fr:${icsText(e.title.split('\n')[0])}`, `DESCRIPTION;LANGUAGE=fr:${icsText(e.title)}`);
      }
      lines.push('END:VEVENT');
    });
  return [...lines, 'END:VCALENDAR', ''].join('\n');
}

const SLOTS = [
  ['08:30', '10:00'],
  ['10:15', '12:15'],
  ['14:00', '16:00'],
  ['16:15', '18:15'],
];
const SUBJECTS = ['Mathématiques', 'Physique', 'Économie', 'Biologie', 'Histoire', 'Statistiques', 'Chimie'];
const TEACHERS = ['Marie Curie', 'Emmy Noether', 'Henri Poincaré', 'Sophie Germain', 'Blaise Pascal'];
/** Classes in a room this week and next: about two slots in three are taken, a different pattern per room. */
function roomEvents(room, r) {
  const out = [];
  for (const week of [0, 1])
    for (let day = 0; day < 5; day++)
      SLOTS.forEach(([start, end], s) => {
        if ((r + day + s + week) % 3 === 0) return;
        const n = r + day * 4 + s;
        out.push(
          event(fromMonday(week * 7 + day), start, end, {
            subject: SUBJECTS[n % SUBJECTS.length],
            teacher: TEACHERS[n % TEACHERS.length],
            group: s % 2 ? `G${(n % 3) + 1}` : undefined,
            room: room.name,
            type: s % 2 ? 'TD' : 'CM',
          }),
        );
      });
  return out;
}

// Izly
const operation = (days, time, label, amount, badge = 'success') => `<li class="list-group-item operation">
  <span class="oeration-date">${izlyAt(days, time)}</span>
  <span class="operation-type">${label}</span>
  <span class="operation-amount">${amount}</span>
  <span class="badge badge-${badge}">${badge === 'success' ? 'Succès' : badge === 'secondary' ? 'En attente' : 'Remboursé'}</span>
</li>`;
const operations = (items) =>
  items.length ? `<ul class="list-group">\n${items.join('\n')}\n</ul>` : '<p class="text-center">Aucun événement</p>';

const CAS_FORM = (error = '') =>
  html(
    'CAS – Connexion (mock)',
    `<h1>Connexion (mock CAS)</h1>
${error && `<p class="error">${error}</p>`}
<form id="fm1" method="post" action="">
  <label>Identifiant <input id="username" name="username" type="text" autocapitalize="none" autocorrect="off"></label>
  <label>Mot de passe <input id="password" name="password" type="password"></label>
  <input type="hidden" name="execution" value="mock-execution-e1s1">
  <input type="hidden" name="_eventId" value="submit">
  <input type="hidden" name="geolocation" value="">
  <button type="submit" name="submitBtn">Se connecter</button>
</form>
<p>Any username and password work, except the password « ${CAS_WRONG_PASSWORD} ».</p>`,
  );

const IZLY_FORM = (error = '') =>
  html(
    'Izly – Connexion (mock)',
    `<h1>Connexion (mock Izly)</h1>
${error && `<p class="error">${error}</p>`}
<form method="post" action="">
  <input name="__RequestVerificationToken" type="hidden" value="mock-request-verification-token">
  <input name="ReturnUrl" type="hidden" value="/">
  <label>Identifiant <input id="Username" name="Username" type="text"></label>
  <label>Code secret <input id="Password" name="Password" type="password" maxlength="6" inputmode="numeric"></label>
  <button type="submit">Se connecter</button>
</form>
<p>Any identifier and 6-digit code work, except the code « ${IZLY_WRONG_CODE} ».</p>`,
  );

const image = (name) => readFileSync(join(OUT, 'images', name)).toString('base64');

// ---- Routes ---------------------------------------------------------------------------------------

const JSON_TYPE = { 'Content-Type': 'application/json; charset=utf-8' };
const HTML_TYPE = { 'Content-Type': 'text/html; charset=utf-8' };
const rule = (target, modifier, operator = 'null', value = '') => ({ target, modifier, operator, value, invert: false });
const noToken = [rule('header', 'token'), rule('header', 'token', 'equals', 'undefined')];
const noIzlySession = [rule('cookie', '.ASPXAUTH')];
const json = (body) => JSON.stringify(body, null, 2);

/**
 * Each route: method, path (Mockoon syntax, `:param`), the real URL it stands for, and responses in
 * priority order: the first whose rules match is sent, the last one is the default. `doc` feeds the
 * OpenAPI document.
 */
const ROUTES = [
  {
    method: 'get',
    path: 'beacon-mock',
    tag: 'Mock',
    summary: 'Mock server information',
    description: 'Used by the app to check the address typed on the onboarding.',
    responses: [
      {
        status: 200,
        headers: JSON_TYPE,
        body: json({ name: 'Beacon mock API', version: 1, prefixes: PREFIXES }),
        schema: 'MockInfo',
      },
    ],
  },

  // -- CAS ------------------------------------------------------------------------------------------
  {
    method: 'get',
    path: 'cas/cas/login',
    real: 'https://cas.univ-avignon.fr/cas/login',
    tag: 'CAS',
    summary: 'CAS login form',
    description:
      'Shown in the login WebViews and read by the headless login (`casLogin.ts`): the `execution` hidden field, ' +
      '`username` and `password` inputs. Sets a session cookie like the real CAS.',
    query: [{ name: 'service', required: true, description: 'Service URL the ticket is for (edt, backend-mobile…).' }],
    responses: [
      {
        status: 200,
        headers: { ...HTML_TYPE, 'Set-Cookie': 'JSESSIONID=mock-cas-session; Path=/cas; HttpOnly' },
        body: CAS_FORM(),
        description: 'The login form.',
      },
    ],
  },
  {
    method: 'post',
    path: 'cas/cas/login',
    real: 'https://cas.univ-avignon.fr/cas/login',
    tag: 'CAS',
    summary: 'CAS login (form submission)',
    description: `Any username / password is accepted, except the password \`${CAS_WRONG_PASSWORD}\`. Success redirects to the service with a one-time ticket.`,
    query: [{ name: 'service', required: true, description: 'Service URL the ticket is for.' }],
    requestBody: { type: 'application/x-www-form-urlencoded', schema: 'CasLoginForm' },
    responses: [
      {
        status: 200,
        label: 'Wrong password: the form again',
        rules: [rule('body', 'password', 'equals', CAS_WRONG_PASSWORD), rule('body', 'password')],
        headers: HTML_TYPE,
        body: CAS_FORM('Mauvais identifiant ou mot de passe (mock).'),
        description: `Wrong credentials (password \`${CAS_WRONG_PASSWORD}\` or empty): the form comes back.`,
      },
      {
        status: 302,
        label: 'Redirect to the service with a ticket',
        headers: { Location: "{{queryParam 'service'}}?ticket=ST-MOCK-{{faker 'string.alphanumeric' 20}}" },
        body: '',
        description: 'Logged in: redirect to `<service>?ticket=ST-…`.',
        responseHeaders: { Location: 'https://edt.univ-avignon.fr/login?ticket=ST-MOCK-abc123' },
      },
    ],
  },

  // -- Timetable API (edt-api) ---------------------------------------------------------------------
  {
    method: 'post',
    path: 'edt-api/api/auth/login',
    real: 'https://edt-api.univ-avignon.fr/api/auth/login',
    tag: 'Timetable',
    summary: 'Exchange a CAS ticket for an API token',
    requestBody: { type: 'application/json', schema: 'TicketExchange' },
    responses: [
      {
        status: 400,
        label: 'No ticket',
        rules: [rule('body', 'ticket')],
        headers: JSON_TYPE,
        body: json({ error: 'No ticket' }),
        description: 'No ticket in the body.',
      },
      {
        status: 200,
        headers: JSON_TYPE,
        body: `{"token": "mock-{{faker 'string.alphanumeric' 32}}", "user": {"uid": "mock", "name": "Étudiant Mock"}}`,
        schema: 'LoginResponse',
        example: { token: 'mock-1a2b3c', user: { uid: 'mock', name: 'Étudiant Mock' } },
      },
    ],
  },
  ...[
    ['users/favoris', 'Saved timetables (favoris)', json({ results: FAVORIS }), 'FavorisResponse'],
    ['salles', 'Rooms, grouped by campus', json({ results: SALLES }), 'SallesResponse'],
    [
      'events_favori/1',
      `Events of favori 1 (« ${FAVORIS[0].name} »), last week to in two weeks`,
      json({ results: personalEvents(1), hashUrl: hashUrl(1) }),
      'EventsResponse',
    ],
    [
      'events_favori/2',
      `Events of favori 2 (« ${FAVORIS[1].name} »)`,
      json({ results: personalEvents(2), hashUrl: hashUrl(2) }),
      'EventsResponse',
    ],
    [
      'events_perso',
      'Events of the default timetable (used when the user has no favoris)',
      json({ results: personalEvents(1), hashUrl: hashUrl(1) }),
      'EventsResponse',
    ],
  ].map(([path, summary, body, schema]) => ({
    method: 'get',
    path: `edt-api/api/${path}`,
    real: `https://edt-api.univ-avignon.fr/api/${path}`,
    tag: 'Timetable',
    summary,
    token: true,
    query: path === 'events_perso' ? [{ name: 'autre', description: 'Always `false`.' }] : undefined,
    responses: [
      {
        status: 401,
        label: 'No token',
        rules: noToken,
        headers: JSON_TYPE,
        body: json({ error: 'Unauthorized' }),
        description: 'No token.',
      },
      { status: 200, headers: JSON_TYPE, body, schema },
    ],
  })),
  {
    method: 'get',
    path: 'edt-api/api/events_favori/:id',
    real: 'https://edt-api.univ-avignon.fr/api/events_favori/{id}',
    tag: 'Timetable',
    summary: 'Events of another favori (unknown id)',
    token: true,
    params: [{ name: 'id', description: 'Favori id.' }],
    responses: [
      {
        status: 401,
        label: 'No token',
        rules: noToken,
        headers: JSON_TYPE,
        body: json({ error: 'Unauthorized' }),
        description: 'No token.',
      },
      {
        status: 404,
        headers: HTML_TYPE,
        body: '<html><head><title>404 Not Found</title></head></html>',
        description: 'Unknown favori.',
      },
    ],
  },
  {
    method: 'get',
    path: 'edt-api/api/exportAgenda/tdoption/:hash',
    real: 'https://edt-api.univ-avignon.fr/api/exportAgenda/tdoption/{hash}',
    tag: 'Timetable',
    summary: 'ICS export of a timetable',
    description:
      'No token: the key is the `hashUrl` of events_perso / events_favori. Used by the background check for ' +
      'timetable changes. Same classes as the JSON (local Paris times here, UTC in the real export), without the ' +
      `cancelled ones. Keys: ${FAVORIS.map((f) => `\`${hashUrl(f.id)}\``).join(', ')}.`,
    params: [{ name: 'hash', description: 'hashUrl of a timetable.' }],
    responses: [
      ...FAVORIS.map((f, i) => ({
        status: 200,
        label: f.name,
        rules: [rule('params', 'hash', 'equals', hashUrl(f.id))],
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: icsExport(f.id),
        hidden: i > 0,
      })),
      {
        status: 404,
        label: 'Unknown key',
        headers: HTML_TYPE,
        body: '<html><head><title>404 Not Found</title></head></html>',
        description: 'Unknown or invalid key.',
      },
    ],
  },
  {
    method: 'get',
    path: 'edt-api/api/events_salle/:code',
    real: 'https://edt-api.univ-avignon.fr/api/events_salle/{code}',
    tag: 'Timetable',
    summary: 'Events of a room, this week and next',
    description: `Rooms: ${ALL_ROOMS.map((r) => `\`${r.code}\``).join(', ')}. Any other code answers an empty list.`,
    token: true,
    params: [{ name: 'code', description: 'Room code (see /salles).' }],
    responses: [
      {
        status: 401,
        label: 'No token',
        rules: noToken,
        headers: JSON_TYPE,
        body: json({ error: 'Unauthorized' }),
        description: 'No token.',
      },
      ...ALL_ROOMS.map((room, r) => ({
        status: 200,
        label: room.name,
        rules: [rule('params', 'code', 'equals', room.code)],
        headers: JSON_TYPE,
        body: json({ results: roomEvents(room, r) }),
        hidden: r > 0, // one example is enough in the OpenAPI document
        schema: 'EventsResponse',
      })),
      {
        status: 200,
        label: 'Unknown room',
        headers: JSON_TYPE,
        body: json({ results: [] }),
        schema: 'EventsResponse',
        hidden: true,
      },
    ],
  },

  // -- Student card (backend-mobile) ---------------------------------------------------------------
  {
    method: 'get',
    path: 'backend-mobile/casauth',
    real: 'https://backend-mobile.univ-avignon.fr/casauth',
    tag: 'Student card',
    summary: 'Redeem a CAS ticket: sets the `jwt` cookie',
    query: [{ name: 'ticket', required: true, description: 'CAS ticket for this service.' }],
    responses: [
      {
        status: 401,
        label: 'No ticket',
        rules: [rule('query', 'ticket')],
        headers: HTML_TYPE,
        body: 'Missing ticket',
        description: 'No ticket.',
      },
      {
        status: 302,
        headers: {
          Location: '/backend-mobile/',
          'Set-Cookie': "jwt=mock.{{faker 'string.alphanumeric' 24}}.jwt; Path=/; HttpOnly; Max-Age=21600",
        },
        body: '',
        description: 'Signed in: the `jwt` cookie (6 h).',
        responseHeaders: { 'Set-Cookie': 'jwt=mock.abc.jwt; Path=/; HttpOnly; Max-Age=21600' },
      },
    ],
  },
  {
    method: 'post',
    path: 'backend-mobile/api/card',
    real: 'https://backend-mobile.univ-avignon.fr/api/card',
    tag: 'Student card',
    summary: 'Card and barcode images',
    jwt: true,
    responses: [
      {
        status: 401,
        label: 'No JWT',
        rules: [rule('header', 'x-jwt')],
        headers: JSON_TYPE,
        body: json({ error: 401 }),
        description: 'No `x-jwt` header.',
      },
      {
        status: 200,
        headers: JSON_TYPE,
        body: json({
          error: 0,
          card: `data:image/png;base64,${image('card.png')}`,
          barCode: image('barcode.png'),
          hasPatch: false,
        }),
        schema: 'CardResponse',
        example: { error: 0, card: 'data:image/png;base64,iVBORw0KGgo…', barCode: 'iVBORw0KGgo…', hasPatch: false },
      },
    ],
  },

  // -- Izly ---------------------------------------------------------------------------------------
  {
    method: 'get',
    path: 'izly/Home/Logon',
    real: 'https://mon-espace.izly.fr/Home/Logon',
    tag: 'Izly',
    summary: 'Izly login form',
    description:
      'Fields `Username`, `Password` (6-digit code) and the `__RequestVerificationToken` anti-forgery token, with its cookie.',
    query: [{ name: 'ReturnUrl', description: '`/`' }],
    responses: [
      {
        status: 200,
        headers: { ...HTML_TYPE, 'Set-Cookie': '__RequestVerificationToken_L2=mock-antiforgery; path=/; HttpOnly' },
        body: IZLY_FORM(),
        description: 'The login form.',
      },
    ],
  },
  {
    method: 'post',
    path: 'izly/Home/Logon',
    real: 'https://mon-espace.izly.fr/Home/Logon',
    tag: 'Izly',
    summary: 'Izly login (form submission)',
    description: `Any identifier and code are accepted, except the code \`${IZLY_WRONG_CODE}\`. Success sets \`.ASPXAUTH\` and redirects to the home page.`,
    requestBody: { type: 'application/x-www-form-urlencoded', schema: 'IzlyLoginForm' },
    responses: [
      {
        status: 200,
        label: 'Wrong code: the form again',
        rules: [
          rule('body', 'Password', 'equals', IZLY_WRONG_CODE),
          rule('body', 'Password'),
          rule('body', '__RequestVerificationToken'),
        ],
        headers: HTML_TYPE,
        body: IZLY_FORM('Identifiant ou code secret incorrect (mock).'),
        description: `Wrong code (\`${IZLY_WRONG_CODE}\`), no code or no anti-forgery token: the form comes back.`,
      },
      {
        status: 302,
        headers: { Location: '/izly/', 'Set-Cookie': ".ASPXAUTH=MOCK{{faker 'string.alphanumeric' 40}}; path=/; HttpOnly" },
        body: '',
        description: 'Logged in: the `.ASPXAUTH` session cookie, redirect to the home page.',
        responseHeaders: { Location: '/izly/', 'Set-Cookie': '.ASPXAUTH=MOCKabc; path=/; HttpOnly' },
      },
    ],
  },
  {
    method: 'get',
    path: 'izly',
    real: 'https://mon-espace.izly.fr/',
    tag: 'Izly',
    summary: 'Home page: balance',
    cookie: true,
    responses: [
      {
        status: 302,
        label: 'No session',
        rules: noIzlySession,
        headers: { Location: '/izly/Home/Logon?ReturnUrl=%2f' },
        body: '',
        description: 'No session: redirect to the login page.',
      },
      {
        status: 200,
        headers: HTML_TYPE,
        body: html(
          'Izly (mock)',
          `<p class="balance-heading-date">Solde au {{now 'dd/MM/yyyy'}} à {{now 'HH:mm'}}</p>
<p id="balance" class="balance-amount">+12,30<sup>€</sup></p>`,
        ),
        description: 'Balance `#balance` and its date `.balance-heading-date`.',
      },
    ],
  },
  ...[
    [
      'GetTopups',
      'Top-ups',
      operations([
        operation(-2, '08:02', 'Rechargement - Carte bancaire', '+20,00 €'),
        operation(-9, '18:40', 'Rechargement - Carte bancaire', '+15,00 €'),
      ]),
    ],
    [
      'GetPayments',
      'Payments',
      operations([
        operation(0, '12:04', 'Paiement - Restaurant Agroparc', '-3,30 €'),
        operation(-1, '12:21', 'Paiement - Cafétéria', '-1,10 €'),
        operation(-3, '12:09', 'Paiement - Restaurant Sainte-Marthe', '-3,30 €', 'secondary'),
        operation(-6, '11:58', 'Paiement - Restaurant Agroparc', '-3,30 €', 'warning'),
      ]),
    ],
    ['GetBankAccountTransfers', 'Bank transfers', operations([])],
  ].map(([name, summary, body]) => ({
    method: 'get',
    path: `izly/Home/${name}`,
    real: `https://mon-espace.izly.fr/Home/${name}`,
    tag: 'Izly',
    summary: `History: ${summary.toLowerCase()} (HTML fragment)`,
    cookie: true,
    responses: [
      {
        status: 500,
        label: 'No session',
        rules: noIzlySession,
        headers: HTML_TYPE,
        body: '',
        description: 'No session (Izly answers XHRs with a bare 500).',
      },
      { status: 200, headers: HTML_TYPE, body, description: '`li.list-group-item` items, or « Aucun événement ».' },
    ],
  })),
  {
    method: 'get',
    path: 'izly/Home/GetCounters',
    real: 'https://mon-espace.izly.fr/Home/GetCounters',
    tag: 'Izly',
    summary: 'Counters (Izly credit in cents, meals…)',
    cookie: true,
    responses: [
      { status: 500, label: 'No session', rules: noIzlySession, headers: HTML_TYPE, body: '', description: 'No session.' },
      {
        status: 200,
        headers: JSON_TYPE,
        body: json([
          { TypeId: 3, Type: 'Crédit Izly', Value: 1230, Order: 1 },
          { TypeId: 1, Type: 'Repas à tarif social', Value: 2, Order: 2 },
        ]),
        schema: 'Counters',
      },
    ],
  },
  {
    method: 'post',
    path: 'izly/Home/CreateQrCodeImg',
    real: 'https://mon-espace.izly.fr/Home/CreateQrCodeImg',
    tag: 'Izly',
    summary: 'A payment QR code, valid 5 minutes',
    cookie: true,
    requestBody: { type: 'application/x-www-form-urlencoded', schema: 'QrCodeRequest' },
    responses: [
      { status: 500, label: 'No session', rules: noIzlySession, headers: HTML_TYPE, body: '', description: 'No session.' },
      {
        status: 200,
        headers: JSON_TYPE,
        body: `{"images": ["${image('qr.png')}"], "validityDate": "{{dateTimeShift date=(now) minutes=5 format='dd/MM/yyyy HH:mm:ss'}}"}`,
        schema: 'QrCode',
        example: { images: ['iVBORw0KGgo…'], validityDate: '28/11/2026 12:09:00' },
      },
    ],
  },
];

// ---- Mockoon environment -------------------------------------------------------------------------

/** Stable UUIDs (diffs stay readable when the file is regenerated). */
const uuid = (name) => {
  const h = createHash('sha1').update(`beacon-mock:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

function mockoonEnvironment() {
  const env = mockoon.BuildEnvironment({ hasDefaultHeader: false, hasDefaultRoute: false });
  Object.assign(env, {
    uuid: uuid('environment'),
    name: 'Beacon mock (university + Izly)',
    port: PORT,
    cors: true,
    proxyReqHeaders: [],
    proxyResHeaders: [],
  });
  for (const r of ROUTES) {
    const id = `${r.method} ${r.path}`;
    const route = {
      ...mockoon.BuildHTTPRoute(false),
      uuid: uuid(id),
      method: r.method,
      endpoint: r.path,
      documentation: [r.summary, r.real && `Real service: ${r.real}`].filter(Boolean).join(' — '),
      responses: r.responses.map((x, i) => ({
        ...mockoon.BuildRouteResponse(),
        uuid: uuid(`${id} ${i}`),
        statusCode: x.status,
        label: x.label ?? '',
        headers: Object.entries(x.headers ?? {}).map(([key, value]) => ({ key, value })),
        body: x.body,
        rules: (x.rules ?? []).map((rl) => ({ ...mockoon.BuildResponseRule(), ...rl })),
        rulesOperator: 'OR',
        default: i === r.responses.length - 1,
      })),
    };
    env.routes.push(route);
    env.rootChildren.push({ type: 'route', uuid: route.uuid });
  }
  return env;
}

// ---- OpenAPI --------------------------------------------------------------------------------------

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const TAGS = {
  Mock: 'About the mock server itself.',
  CAS: 'Single sign-on (cas.univ-avignon.fr): used by the login WebViews and the headless re-login.',
  Timetable: 'Timetable API (edt-api.univ-avignon.fr): favoris, rooms and events.',
  'Student card': 'Card images from the university mobile backend (backend-mobile.univ-avignon.fr).',
  Izly: 'Crous payment account (mon-espace.izly.fr): server-rendered pages and XHR answers.',
};
const SCHEMAS = {
  MockInfo: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      version: { type: 'integer' },
      prefixes: { type: 'object', additionalProperties: { type: 'string' } },
    },
  },
  CasLoginForm: {
    type: 'object',
    required: ['username', 'password', 'execution'],
    properties: {
      username: { type: 'string' },
      password: { type: 'string' },
      execution: { type: 'string', description: 'Hidden field of the form.' },
      _eventId: { type: 'string', const: 'submit' },
      geolocation: { type: 'string' },
    },
  },
  TicketExchange: {
    type: 'object',
    required: ['ticket', 'service'],
    properties: {
      ticket: { type: 'string', example: 'ST-MOCK-abc123' },
      service: { type: 'string', example: 'https://edt.univ-avignon.fr' },
      version: { type: 'string' },
    },
  },
  LoginResponse: {
    type: 'object',
    required: ['token', 'user'],
    properties: {
      token: { type: 'string' },
      user: { type: 'object', properties: { uid: { type: 'string' }, name: { type: 'string' } } },
    },
  },
  Favori: {
    type: 'object',
    required: ['id', 'name', 'defaut'],
    properties: {
      id: { type: 'integer' },
      name: { type: 'string' },
      defaut: { type: 'boolean', description: 'The timetable events_perso returns.' },
      saPromo: { type: 'boolean' },
      createdAt: { type: 'object', properties: { date: { type: 'string' }, timezone: { type: 'string' } } },
    },
  },
  FavorisResponse: { type: 'object', properties: { results: { type: 'array', items: ref('Favori') } } },
  Salle: {
    type: 'object',
    required: ['name', 'code'],
    properties: { name: { type: 'string' }, code: { type: 'string' }, searchString: { type: 'string' } },
  },
  Campus: {
    type: 'object',
    required: ['letter', 'names'],
    properties: { letter: { type: 'string', description: 'Campus name.' }, names: { type: 'array', items: ref('Salle') } },
  },
  SallesResponse: { type: 'object', properties: { results: { type: 'array', items: ref('Campus') } } },
  RoomEvent: {
    type: 'object',
    required: ['start', 'end', 'title', 'type'],
    properties: {
      start: { type: 'string', format: 'date-time', example: '2026-11-30T08:30:00+01:00' },
      end: { type: 'string', format: 'date-time', example: '2026-11-30T10:00:00+01:00' },
      title: {
        type: 'string',
        description: 'Multi-line "Key : value" text (Matière, Enseignant, TD, Salle, Type…).',
        example: 'Matière : Algorithmique avancée\nEnseignant : Ada Lovelace\nSalle : Amphi Ada Lovelace\nType : CM\n',
      },
      type: { type: 'string', description: 'CM, TD, TP, Evaluation, Annulation or empty (travel slots, public holidays).' },
      code: { type: ['string', 'null'] },
      memo: { type: ['string', 'null'] },
      favori: { type: 'string' },
    },
  },
  EventsResponse: {
    type: 'object',
    properties: {
      results: { type: 'array', items: ref('RoomEvent') },
      hashUrl: { type: 'string', description: 'Key of the ICS export (exportAgenda/tdoption/{hash}). Not in events_salle.' },
    },
  },
  CardResponse: {
    type: 'object',
    required: ['error'],
    properties: {
      error: { type: 'integer', description: '0 = success.' },
      card: { type: 'string', description: 'Base64 image (optionally a data: URI) of the card.' },
      barCode: { type: 'string', description: 'Base64 image of the barcode.' },
      hasPatch: { type: 'boolean' },
    },
  },
  IzlyLoginForm: {
    type: 'object',
    required: ['Username', 'Password', '__RequestVerificationToken'],
    properties: {
      Username: { type: 'string' },
      Password: { type: 'string', description: '6-digit code.' },
      __RequestVerificationToken: { type: 'string' },
      ReturnUrl: { type: 'string', example: '/' },
    },
  },
  Counters: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        TypeId: { type: 'integer', description: '3 = Izly credit (Value in cents).' },
        Type: { type: 'string' },
        Value: { type: 'number' },
        Order: { type: 'integer' },
      },
    },
  },
  QrCodeRequest: { type: 'object', properties: { numberOfQrCodes: { type: 'integer', example: 1 } } },
  QrCode: {
    type: 'object',
    properties: {
      images: { type: 'array', items: { type: 'string', description: 'Base64 PNG.' } },
      validityDate: { type: 'string', description: 'Paris time, "DD/MM/YYYY HH:MM:SS".', example: '28/11/2026 12:09:00' },
    },
  },
};

/** Static example of a templated body (dates resolved for a fixed Monday 30 November 2026). */
const exampleOf = (body) =>
  body
    .replace(/\{\{dateTimeShift date=\(now\) days=[^}]*format='yyyy-MM-dd'\}\}/g, '2026-11-30')
    .replace(/\{\{dateTimeShift date=\(now\) days=[^}]*format='xxx'\}\}/g, '+01:00')
    .replace(/\{\{dateTimeShift date=\(now\) days=[^}]*format='dd\/MM\/yyyy'\}\}/g, '30/11/2026')
    .replace(/\{\{now 'dd\/MM\/yyyy'\}\}/g, '30/11/2026')
    .replace(/\{\{now 'HH:mm'\}\}/g, '12:00');

/** Examples keep the first few items of each list. */
const shorten = (v) =>
  Array.isArray(v)
    ? v.slice(0, 3).map(shorten)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorten(x)]))
      : v;

function openapi() {
  const paths = {};
  const tags = new Set();
  for (const r of ROUTES) {
    const path = `/${r.path.replace(/:(\w+)/g, '{$1}')}`;
    tags.add(r.tag);
    const parameters = [
      ...(r.params ?? []).map((p) => ({
        name: p.name,
        in: 'path',
        required: true,
        description: p.description,
        schema: { type: 'string' },
      })),
      ...(r.query ?? []).map((p) => ({
        name: p.name,
        in: 'query',
        required: !!p.required,
        description: p.description,
        schema: { type: 'string' },
      })),
    ];
    const security = r.token ? [{ edtToken: [] }] : r.jwt ? [{ cardJwt: [] }] : r.cookie ? [{ izlySession: [] }] : [];
    const responses = {};
    for (const x of r.responses) {
      if (x.hidden || responses[x.status]) continue;
      const type = x.headers?.['Content-Type']?.split(';')[0];
      const content =
        type === 'application/json'
          ? {
              'application/json': {
                ...(x.schema && { schema: ref(x.schema) }),
                example: x.example ?? shorten(JSON.parse(exampleOf(x.body))),
              },
            }
          : (type === 'text/html' || type === 'text/plain') && x.body
            ? { [type]: { schema: { type: 'string' }, example: exampleOf(x.body) } }
            : undefined;
      const headers =
        x.responseHeaders ?? Object.fromEntries(Object.entries(x.headers ?? {}).filter(([k]) => k !== 'Content-Type'));
      responses[x.status] = {
        description: x.description ?? x.label ?? 'OK',
        ...(Object.keys(headers).length && {
          headers: Object.fromEntries(
            Object.entries(headers).map(([k, v]) => [k, { schema: { type: 'string' }, example: exampleOf(v) }]),
          ),
        }),
        ...(content && { content }),
      };
    }
    (paths[path] ??= {})[r.method] = {
      tags: [r.tag],
      summary: r.summary,
      description: [r.description, r.real && `Stands for \`${r.method.toUpperCase()} ${r.real}\`.`].filter(Boolean).join('\n\n'),
      operationId: `${r.method}_${r.path.replace(/[^A-Za-z0-9]+/g, '_')}`,
      security,
      ...(parameters.length && { parameters }),
      ...(r.requestBody && {
        requestBody: { required: true, content: { [r.requestBody.type]: { schema: ref(r.requestBody.schema) } } },
      }),
      responses,
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Beacon mock API (university + Izly)',
      version: '1.0.0',
      description:
        'Mock of the services Beacon uses at Avignon Université and Izly, for development builds (onboarding → "Use mock API"). ' +
        'Each real host is served under its own prefix with its path unchanged: ' +
        Object.entries(PREFIXES)
          .map(([host, prefix]) => `\`https://${host}/…\` → \`/${prefix}/…\``)
          .join(', ') +
        `.\n\nTest accounts: CAS accepts any username and password except the password \`${CAS_WRONG_PASSWORD}\`; ` +
        `Izly accepts any identifier and code except the code \`${IZLY_WRONG_CODE}\`.\n\n` +
        'Generated by `scripts/gen-mock-api.mjs` with the Mockoon environment `beacon.mockoon.json` (which holds the ' +
        'actual behaviour: rules, cookies, dates relative to today).',
    },
    servers: [{ url: `http://localhost:${PORT}`, description: 'Mockoon (npm run mock:api)' }],
    tags: [...tags].map((name) => ({ name, description: TAGS[name] })),
    paths,
    components: {
      securitySchemes: {
        edtToken: {
          type: 'apiKey',
          in: 'header',
          name: 'token',
          description: 'Timetable API token, from POST /edt-api/api/auth/login.',
        },
        cardJwt: {
          type: 'apiKey',
          in: 'header',
          name: 'x-jwt',
          description: 'The `jwt` cookie set by GET /backend-mobile/casauth.',
        },
        izlySession: {
          type: 'apiKey',
          in: 'cookie',
          name: '.ASPXAUTH',
          description: 'Izly session cookie, from POST /izly/Home/Logon.',
        },
      },
      schemas: SCHEMAS,
    },
  };
}

// ---- Output ---------------------------------------------------------------------------------------

if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(join(OUT, 'beacon.mockoon.json'), `${JSON.stringify(mockoonEnvironment(), null, 2)}\n`);
  writeFileSync(
    join(OUT, 'openapi.yaml'),
    `# Generated by scripts/gen-mock-api.mjs: edit the script, then run \`npm run mock:build\`.\n${YAML.stringify(openapi(), { lineWidth: 0 })}`,
  );
  console.log(`mock-api: ${ROUTES.length} routes → beacon.mockoon.json, openapi.yaml`);
}
