// Calls edt-api directly. Unlike browsers, iOS/Android let us set Origin.
import { API_BASE, createEdtClient, OFFICIAL_ORIGIN_HEADERS } from './edt-core';
import { withDemo } from './demo/edt';
import { apiUrl } from './mockApi';

export * from './edt-core';
// `apiUrl`: the development mock API when it's on (mockApi.ts), else the real one. `withDemo`: calls with the
// demo token are answered on the device (demo/).
export const edt = withDemo(createEdtClient(() => apiUrl(API_BASE), OFFICIAL_ORIGIN_HEADERS));
