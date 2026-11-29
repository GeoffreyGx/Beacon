// Switches the app language in tests: the language is applied by <I18nProvider> when it renders,
// and the debug override (dev builds, so under Jest too) takes priority over the OS / user choice.
import { act, render } from '@testing-library/react-native';
import { getLang, setForcedLang, I18nProvider, type Lang } from '../src/lib/i18n';

export async function setLang(lang: Lang) {
  setForcedLang(lang);
  const view = await render(
    <I18nProvider>
      <></>
    </I18nProvider>,
  );
  // The provider first waits for the saved language (an async keychain read).
  for (let i = 0; i < 10 && getLang() !== lang; i++) await act(async () => {});
  await view.unmount();
  if (getLang() !== lang) throw new Error(`language still ${getLang()}`);
}
