import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Preferences, type SignatureRecord } from '../api';
import { applyLanguage } from '../i18n/language';
import { setDisplayTimeZone } from '../mail/format';
import { Icon, Logo } from '../ui/icons';
import { DEFAULT_PREFS, PrefsContext } from '../ui/prefs-context';
import { applyTheme, effectiveTheme } from '../ui/theme';
import { useToast } from '../ui/toast-context';
import About from './About';
import Compose, { type ComposeInit } from './Compose';
import Contacts from './Contacts';
import Guide from './Guide';
import Mailbox from './Mailbox';
import Settings from './Settings';

export type View = 'mail' | 'contacts' | 'settings';

/** Signed-in app: the rail, the current view, and the compose window shared by all views. */
export default function Shell({ email, onLogout }: { email: string; onLogout: () => void }) {
  const { t } = useTranslation('shell');
  const toast = useToast();
  const [view, setView] = useState<View>('mail');
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFS);
  const [signatures, setSignatures] = useState<SignatureRecord[]>([]);
  const [compose, setCompose] = useState<ComposeInit | null>(null);
  const [about, setAbout] = useState(false);
  const [mailVersion, setMailVersion] = useState(0);
  const [guide, setGuide] = useState(false);

  const apply = useCallback((p: Preferences) => {
    applyTheme(p.theme);
    applyLanguage(p.language);
    setDisplayTimeZone(p.timeZone);
    setPrefs(p);
  }, []);

  const loadSignatures = useCallback(() => {
    api.signatures().then(setSignatures, () => undefined);
  }, []);

  useEffect(() => {
    api.preferences().then(
      (p) => {
        apply(p);
        if (!p.onboarded) setGuide(true); // first sign-in: show the welcome guide
      },
      (e: Error) => toast('error', e.message),
    );
    loadSignatures();
  }, [toast, loadSignatures, apply]);

  const prefsState = useMemo(
    () => ({
      prefs,
      save: async (change: Partial<Preferences>) => apply(await api.savePreferences(change)),
      reset: async () => {
        await api.resetPreferences();
        apply(await api.preferences());
      },
    }),
    [prefs, apply],
  );

  async function toggleTheme() {
    try {
      await prefsState.save({ theme: effectiveTheme() === 'dark' ? 'light' : 'dark' });
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  const composerSignatures = useMemo(
    () => Object.fromEntries(signatures.map((s) => [s.id, { label: s.name, content: s.content }])),
    [signatures],
  );
  const dark = (prefs.theme === 'system' ? effectiveTheme() : prefs.theme) === 'dark';

  const startGuide = () => {
    setView('mail');
    setGuide(true);
  };
  const endGuide = () => {
    setGuide(false);
    if (!prefs.onboarded) prefsState.save({ onboarded: true }).catch(() => undefined);
  };

  const nav = (id: View, label: string, icon: ReactNode, tip: string) => (
    <button type="button" className={`rail-btn ${view === id ? 'active' : ''}`} aria-current={view === id ? 'page' : undefined} data-guide={id} data-tip={tip} onClick={() => setView(id)}>
      <span className="rail-icon">{icon}</span>
      {label}
    </button>
  );

  return (
    <PrefsContext.Provider value={prefsState}>
      <div className={`app ${prefs.density === 'compact' ? 'compact' : ''}`}>
        <a className="skip-link" href="#main">{t('rail.skipToMain')}</a>
        <nav className="rail" aria-label={t('rail.mainNav')}>
          <button
            type="button"
            className="rail-logo"
            aria-label={t('rail.goToInbox')}
            data-tip={t('rail.goToInbox')}
            onClick={() => {
              setView('mail');
              setMailVersion((v) => v + 1); // refresh the list when already on mail
            }}
          >
            <Logo size={34} />
          </button>
          <button type="button" className="rail-btn compose" data-guide="compose" data-tip={t('rail.composeTip')} onClick={() => setCompose({})}>
            <span className="rail-icon">{Icon.compose}</span>{t('rail.compose')}
          </button>
          {nav('mail', t('rail.mail'), Icon.mail, t('rail.mailTip'))}
          {nav('contacts', t('rail.contacts'), Icon.contacts, t('rail.contactsTip'))}
          {nav('settings', t('rail.settings'), Icon.settings, t('rail.settingsTip'))}
          <span className="grow" />
          <button type="button" className="rail-btn secondary" data-tip={t('rail.helpTip')} onClick={startGuide}>
            <span className="rail-icon">{Icon.help}</span>{t('rail.help')}
          </button>
          <button type="button" className="rail-btn secondary" data-tip={dark ? t('rail.lightModeTip') : t('rail.darkModeTip')} onClick={toggleTheme}>
            <span className="rail-icon">{dark ? Icon.sun : Icon.moon}</span>
            {dark ? t('rail.lightMode') : t('rail.darkMode')}
          </button>
          <button type="button" className="rail-btn secondary" data-tip={t('rail.aboutTip')} onClick={() => setAbout(true)}>
            <span className="rail-icon">{Icon.info}</span>{t('rail.about')}
          </button>
          <button type="button" className="rail-btn danger" data-tip={t('rail.signOutTip')} onClick={onLogout}>
            <span className="rail-icon">{Icon.power}</span>{t('rail.signOut')}
          </button>
        </nav>

        {view === 'mail' && <Mailbox email={email} onCompose={setCompose} version={mailVersion} />}
        {view === 'contacts' && <Contacts onCompose={setCompose} />}
        {view === 'settings' && <Settings email={email} signatures={signatures} onSignaturesChanged={loadSignatures} onAbout={() => setAbout(true)} onGuide={startGuide} />}

        {compose && (
          <Compose
            init={compose}
            signatures={composerSignatures}
            defaultSignatureId={signatures.find((s) => s.isDefault)?.id}
            onClose={() => {
              setCompose(null);
              setMailVersion((v) => v + 1); // a draft may have been saved or discarded
            }}
            onSent={(sentCopy) => {
              // The message was delivered in every case; only the Sent copy can differ.
              if (sentCopy === 'failed') toast('info', t('send.sentCopyFailed'));
              else if (sentCopy === 'no_folder') toast('info', t('send.sentNoSentFolder'));
              else toast('success', t('send.sent'));
              setMailVersion((v) => v + 1);
            }}
            onDraftSaved={() => setMailVersion((v) => v + 1)}
          />
        )}
        {about && <About onClose={() => setAbout(false)} />}
        {guide && <Guide onDone={endGuide} />}
      </div>
    </PrefsContext.Provider>
  );
}
