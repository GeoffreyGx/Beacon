// Fallback when there are no usable saved credentials for the headless card fetch:
// shows the real CAS page for the backend-mobile service and catches the redirect
// back to /casauth, so the app redeems the ticket itself (lib/mobileCard.ts).
import { useRef } from 'react';
import { WebView } from 'react-native-webview';
import { MOBILE_CAS_LOGIN_URL, extractMobileTicket } from '../lib/mobileCard';
import { apiUrl } from '../lib/mockApi';
import { allowOnly } from '../lib/webview';

/** Pages this WebView may show (the /casauth redirect is intercepted before loading). */
const HOSTS = ['cas.univ-avignon.fr'];

export function CardLogin({ onTicket }: { onTicket: (ticket: string) => void }) {
  const handled = useRef(false);
  const take = (url: string) => {
    const ticket = extractMobileTicket(url);
    if (!ticket) return false;
    if (!handled.current) {
      handled.current = true;
      onTicket(ticket);
    }
    return true;
  };

  return (
    <WebView
      source={{ uri: apiUrl(MOBILE_CAS_LOGIN_URL) }} // the development mock API's page when it's on
      incognito // same as the timetable login: don't keep a CAS session around
      // Block the /casauth load: the ticket is single-use and the app redeems it.
      onShouldStartLoadWithRequest={(req) => (take(req.url) ? false : allowOnly(req, HOSTS))}
      // Fallback for platforms that don't route redirects through the hook above.
      onNavigationStateChange={(nav) => take(nav.url)}
      style={{ flex: 1 }}
    />
  );
}
