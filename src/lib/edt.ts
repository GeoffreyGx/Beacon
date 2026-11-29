// Calls edt-api directly. Unlike browsers, iOS/Android let us set Origin.
import { API_BASE, createEdtClient, OFFICIAL_ORIGIN_HEADERS } from './edt-core';
import { apiUrl } from './mockApi';

export * from './edt-core';
// `apiUrl`: the development mock API when it's on (mockApi.ts), else the real one.
export const edt = createEdtClient(() => apiUrl(API_BASE), OFFICIAL_ORIGIN_HEADERS);
