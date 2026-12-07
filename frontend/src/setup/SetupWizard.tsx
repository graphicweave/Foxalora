import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Icon, Logo } from '../ui/icons';
import { explainReason, SetupError, setupApi, type ServerSettings, type SetupCheck, type TestResult } from './setup-api';
import './setup.css';

/**
 * First-run setup wizard (FOX-099), opened from the link deploy/install.sh prints:
 *   https://webmail.example.com/setup#token=...
 * The token stays in the URL fragment (never sent to the server in the URL, never in
 * access logs) and is passed in a header. Once setup finishes, the API locks the wizard.
 */

const STEP_KEYS = ['check', 'administrator', 'mailServer', 'domains', 'finish'] as const;
const IMAP_MODE_KEYS = ['993-tls', '143-starttls'] as const;
const SMTP_MODE_KEYS = ['465-tls', '587-starttls', '25-starttls'] as const;
type ImapMode = (typeof IMAP_MODE_KEYS)[number];
type SmtpMode = (typeof SMTP_MODE_KEYS)[number];

const mode = (m: string) => { const [p, t] = m.split('-'); return { port: Number(p), tls: t as 'tls' | 'starttls' }; };
const tokenFrom = (s: string) => (/(?:^|[#&?])token=([A-Za-z0-9_-]+)/.exec(s)?.[1] ?? (/^[A-Za-z0-9_-]{32,}$/.test(s.trim()) ? s.trim() : ''));
/** Well-known providers whose outgoing server differs from IMAP, or that file sent mail themselves. Hints only. */
const PROVIDERS: { match: RegExp; name: string; smtp: string; smtpMode: SmtpMode; savesSent: boolean }[] = [
  { match: /^imap\.(gmail|googlemail)\.com$/, name: 'Gmail', smtp: 'smtp.gmail.com', smtpMode: '465-tls', savesSent: true },
  { match: /^(outlook\.office365\.com|imap-mail\.outlook\.com)$/, name: 'Microsoft 365', smtp: 'smtp.office365.com', smtpMode: '587-starttls', savesSent: true },
  { match: /^imap\.mail\.yahoo\.com$/, name: 'Yahoo Mail', smtp: 'smtp.mail.yahoo.com', smtpMode: '465-tls', savesSent: true },
  { match: /^imap\.zoho\.(com|eu|in)$/, name: 'Zoho Mail', smtp: '', smtpMode: '465-tls', savesSent: false },
];
const knownProvider = (host: string) => {
  const p = PROVIDERS.find((x) => x.match.test(host));
  if (p?.name === 'Zoho Mail') return { ...p, smtp: host.replace(/^imap\./, 'smtp.') };
  return p;
};
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export default function SetupWizard() {
  const { t } = useTranslation('setup');
  const [token, setToken] = useState(() => tokenFrom(window.location.hash));
  const [pasted, setPasted] = useState('');
  const [closed, setClosed] = useState(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // Step 1
  const [checks, setChecks] = useState<SetupCheck[] | null>(null);
  // Step 2
  const [organisation, setOrganisation] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPassword2, setAdminPassword2] = useState('');
  // Step 3
  const [imapHost, setImapHost] = useState('');
  const [imapMode, setImapMode] = useState<ImapMode>('993-tls');
  const [smtpSame, setSmtpSame] = useState(true);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpMode, setSmtpMode] = useState<SmtpMode>('587-starttls');
  const [allowPrivate, setAllowPrivate] = useState(false);
  const [savesSent, setSavesSent] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [testPassword, setTestPassword] = useState('');
  const [test, setTest] = useState<{ key: string; result: TestResult } | null>(null);
  // The settings the operator agreed to continue with despite a failed test; a change needs a new test.
  const [skipKey, setSkipKey] = useState<string | null>(null);
  // Step 4
  const [domainsText, setDomainsText] = useState('');
  const [done, setDone] = useState(false);

  const server: ServerSettings = useMemo(() => {
    const i = mode(imapMode), s = mode(smtpMode);
    const host = imapHost.trim().toLowerCase();
    return { imapHost: host, imapPort: i.port, imapTls: i.tls, smtpHost: smtpSame ? host : smtpHost.trim().toLowerCase(), smtpPort: s.port, smtpTls: s.tls, allowPrivate, savesSent };
  }, [imapHost, imapMode, smtpSame, smtpHost, smtpMode, allowPrivate, savesSent]);
  // What the connection test depends on (where sent mail is filed does not change the connection).
  const serverKey = JSON.stringify({ ...server, savesSent: undefined });
  const testCurrent = test?.key === serverKey ? test.result : null; // a changed setting needs a new test
  const testPassed = !!testCurrent && testCurrent.imap.ok && testCurrent.smtp.ok;
  const skipTest = !!testCurrent && !testPassed && skipKey === serverKey;
  const failedParts = testCurrent ? (['imap', 'smtp'] as const).filter((k) => !testCurrent[k].ok) : [];
  const failedKey = failedParts.length === 2 ? 'both' : failedParts[0];
  const provider = knownProvider(server.imapHost);
  // SMTP failed on the IMAP host: the usual cause is a provider with a separate outgoing server.
  const suggestSmtp = smtpSame && !!testCurrent && testCurrent.imap.ok && !testCurrent.smtp.ok;
  const smtpGuess = provider?.smtp ?? (server.imapHost.startsWith('imap.') ? `smtp.${server.imapHost.slice(5)}` : '');
  const domains = useMemo(() => [...new Set(domainsText.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))], [domainsText]);
  const badDomains = domains.filter((d) => !DOMAIN.test(d));

  const fail = useCallback((e: unknown) => {
    if (e instanceof SetupError && e.status === 404) setClosed(true);
    else setError(e instanceof Error ? e.message : t('common:genericError'));
  }, [t]);

  const loadChecks = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const r = await setupApi.checks(token);
      setChecks(r.checks);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }, [token, fail]);

  useEffect(() => {
    if (!token) return;
    let live = true;
    setupApi.checks(token)
      .then((r) => { if (live) setChecks(r.checks); })
      .catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [token, fail]);
  useEffect(() => { heading.current?.focus(); }, [step, done]);

  function go(next: number) { setError(''); setStep(next); }

  function submitAdmin(e: FormEvent) {
    e.preventDefault();
    if (adminPassword.length < 12) return setError(t('admin.errors.tooShort'));
    if (adminPassword !== adminPassword2) return setError(t('admin.errors.mismatch'));
    if (adminPassword.trim().toLowerCase() === adminEmail.trim().toLowerCase()) return setError(t('admin.errors.equalsEmail'));
    go(2);
  }

  async function runTest() {
    setBusy(true); setError('');
    try {
      const mailbox = testEmail.trim() || testPassword ? { email: testEmail.trim(), password: testPassword } : undefined;
      const result = await setupApi.testServer(token, server, mailbox);
      setTest({ key: serverKey, result });
      if ([result.imap, result.smtp].some((r) => r.reason === 'SSRF_BLOCKED')) setAdvancedOpen(true);
      if (!domainsText && testEmail.includes('@')) setDomainsText(testEmail.split('@')[1].toLowerCase());
    } catch (e) { fail(e); } finally {
      setTestPassword(''); // the test mailbox password is used once and not kept
      setBusy(false);
    }
  }

  function submitServer(e: FormEvent) {
    e.preventDefault();
    if (!testCurrent) return setError(test ? t('server.errors.stale') : t('server.errors.testFirst'));
    if (!testPassed && !skipTest) return setError(t('server.errors.failed'));
    if (!domainsText && imapHost.includes('.')) setDomainsText(imapHost.trim().toLowerCase().replace(/^(mail|imap|mx)\./, ''));
    go(3);
  }

  function submitDomains(e: FormEvent) {
    e.preventDefault();
    if (!domains.length) return setError(t('domains.errors.empty'));
    if (badDomains.length) return setError(t('domains.errors.invalid', { list: badDomains.join(', ') }));
    go(4);
  }

  async function finish() {
    setBusy(true); setError('');
    try {
      await setupApi.complete(token, { organisation: organisation.trim(), admin: { email: adminEmail.trim(), password: adminPassword }, server, domains });
      setAdminPassword(''); setAdminPassword2('');
      history.replaceState(null, '', '/setup'); // the token is spent; drop it from the address bar
      setDone(true);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  // ---- screens ----

  const shell = (title: string, body: React.ReactNode, showSteps = true) => (
    <main className="setup-page">
      <div className="setup-card">
        <header className="setup-head">
          <Logo size={34} className="brand" />
          <div><div className="setup-product">{t('common:appName')}</div><div className="muted small">{t('tagline')}</div></div>
        </header>
        {showSteps && (
          <ol className="setup-steps" aria-label={t('steps.ariaLabel')}>
            {STEP_KEYS.map((s, i) => (
              <li key={s} className={i < step ? 'done' : i === step ? 'current' : ''} aria-current={i === step ? 'step' : undefined}>
                <span className="dot">{i < step ? Icon.check : i + 1}</span><span className="label">{t(`steps.${s}`)}</span>
              </li>
            ))}
          </ol>
        )}
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        {body}
        {error && <div className="notice error" role="alert">{Icon.alert}<span>{error}</span></div>}
      </div>
    </main>
  );

  if (closed) {
    return shell(t('closed.title'), (
      <>
        <p>{t('closed.body')}</p>
        <p className="muted"><Trans t={t} i18nKey="closed.hint" values={{ host: window.location.host }} components={{ cmd: <code />, url: <code /> }} /></p>
        <a className="button-link" href="/">{t('closed.goToWebmail')}</a>
      </>
    ), false);
  }

  if (!token) {
    return shell(t('link.title'), (
      <form className="setup-form" onSubmit={(e) => { e.preventDefault(); const tok = tokenFrom(pasted); if (tok) { setPasted(''); setToken(tok); } else setError(t('link.invalid')); }}>
        <p><Trans t={t} i18nKey="link.intro" components={{ c: <code /> }} /></p>
        <label>{t('link.label')}<input value={pasted} onChange={(e) => setPasted(e.target.value)} autoComplete="off" spellCheck={false} placeholder={`https://${window.location.host}/setup#token=...`} required /></label>
        <div className="setup-actions"><span /><button className="primary">{t('continue')}</button></div>
      </form>
    ), false);
  }

  if (done) {
    const url = `${window.location.origin}/`;
    return shell(t('done.title'), (
      <>
        <div className="setup-success">{Icon.check}<span>{t('done.locked')}</span></div>
        <p>{t('done.signInIntro')}</p>
        <p className="setup-url"><a href={url}>{url}</a></p>
        <ul className="setup-list">
          <li>{t('done.domains', { domains: domains.join(', ') })}</li>
          <li>{t('done.mailServer', { host: server.imapHost })}</li>
          <li>{t('done.administrator', { email: adminEmail.trim().toLowerCase() })}</li>
        </ul>
        <p className="muted small"><Trans t={t} i18nKey="done.adminCliNote" components={{ cmd: <code /> }} /></p>
        <div className="setup-actions"><span /><a className="button-link primary" href="/">{t('done.openWebmail')}</a></div>
      </>
    ), false);
  }

  if (step === 0) {
    const failed = checks?.some((c) => c.status === 'fail');
    return shell(t('check.title'), (
      <>
        <p className="muted">{t('check.intro')}</p>
        {checks === null ? <p className="muted">{t('check.checking')}</p> : (
          <ul className="setup-checks" aria-live="polite">
            {checks.map((c) => (
              <li key={c.id} className={c.status}>
                <span className="status" aria-label={c.status === 'ok' ? t('check.statusOk') : c.status === 'warn' ? t('check.statusWarn') : t('check.statusFail')}>{c.status === 'ok' ? Icon.check : Icon.alert}</span>
                <div><strong>{c.label}</strong><div className="muted small">{c.detail}</div></div>
              </li>
            ))}
          </ul>
        )}
        <div className="setup-actions">
          <button type="button" className="ghost" onClick={loadChecks} disabled={busy}>{t('check.checkAgain')}</button>
          <button type="button" className="primary" disabled={!checks || failed || busy} onClick={() => go(1)}>{t('continue')}</button>
        </div>
        {failed && <p className="muted small">{t('check.fixAndRetry')}</p>}
      </>
    ));
  }

  if (step === 1) {
    return shell(t('admin.title'), (
      <form className="setup-form" onSubmit={submitAdmin}>
        <label>{t('admin.companyName')}<input value={organisation} onChange={(e) => setOrganisation(e.target.value)} maxLength={200} required autoFocus placeholder={t('admin.companyPlaceholder')} /></label>
        <label>{t('admin.email')}<input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} autoComplete="username" required placeholder="admin@hostco.com" /></label>
        <label>{t('admin.password')}<input type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} autoComplete="new-password" minLength={12} maxLength={200} required aria-describedby="pw-hint" /></label>
        <label>{t('admin.repeatPassword')}<input type="password" value={adminPassword2} onChange={(e) => setAdminPassword2(e.target.value)} autoComplete="new-password" required /></label>
        <p id="pw-hint" className="muted small">{t('admin.passwordHint')}</p>
        <div className="setup-actions"><button type="button" className="ghost" onClick={() => go(0)}>{t('common:back')}</button><button className="primary">{t('continue')}</button></div>
      </form>
    ));
  }

  if (step === 2) {
    return shell(t('server.title'), (
      <form className="setup-form" onSubmit={submitServer}>
        <p className="muted">{t('server.intro')}</p>
        <div className="setup-row">
          <label>{t('server.imapLabel')}<input value={imapHost} onChange={(e) => setImapHost(e.target.value)} required autoFocus placeholder="mail.hostco.com" spellCheck={false} autoCapitalize="off" /></label>
          <label>{t('server.securityLabel')}<select value={imapMode} onChange={(e) => setImapMode(e.target.value as ImapMode)}>{IMAP_MODE_KEYS.map((k) => <option key={k} value={k}>{t(`server.imapModes.${k}`)}</option>)}</select></label>
        </div>
        <label className="check"><input type="checkbox" checked={smtpSame} onChange={(e) => setSmtpSame(e.target.checked)} />{t('server.smtpSame')}</label>
        <div className="setup-row">
          {!smtpSame && <label>{t('server.smtpLabel')}<input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} required placeholder="smtp.hostco.com" spellCheck={false} autoCapitalize="off" /></label>}
          <label>{t('server.smtpSecurityLabel')}<select value={smtpMode} onChange={(e) => setSmtpMode(e.target.value as SmtpMode)}>{SMTP_MODE_KEYS.map((k) => <option key={k} value={k}>{t(`server.smtpModes.${k}`)}</option>)}</select></label>
        </div>
        <details className="setup-advanced" open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}>
          <summary>{t('server.advanced')}</summary>
          <label className="check"><input type="checkbox" checked={allowPrivate} onChange={(e) => setAllowPrivate(e.target.checked)} />{t('server.allowPrivate')}</label>
          <label className="check"><input type="checkbox" checked={savesSent} onChange={(e) => setSavesSent(e.target.checked)} />{t('server.savesSent')}</label>
        </details>

        <fieldset className="setup-test">
          <legend>{t('server.test.legend')}</legend>
          <p className="muted small">{t('server.test.hint')}</p>
          <div className="setup-row">
            <label>{t('server.test.mailbox')}<input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} autoComplete="off" placeholder="someone@hostco.com" /></label>
            <label>{t('server.test.password')}<input type="password" value={testPassword} onChange={(e) => setTestPassword(e.target.value)} autoComplete="off" /></label>
          </div>
          <button type="button" className="ghost" onClick={runTest} disabled={busy || !imapHost.trim()}>{busy ? t('server.test.running') : t('server.test.run')}</button>
          {testCurrent && (
            <ul className="setup-checks" aria-live="polite">
              {(['imap', 'smtp'] as const).map((k) => {
                const r = testCurrent[k];
                const what = k === 'imap' ? t('server.test.targetImap', { host: server.imapHost, port: server.imapPort }) : t('server.test.targetSmtp', { host: server.smtpHost, port: server.smtpPort });
                return (
                  <li key={k} className={r.ok ? 'ok' : 'fail'}>
                    <span className="status">{r.ok ? Icon.check : Icon.alert}</span>
                    <div><strong>{what}</strong><div className="muted small">{r.ok ? (testCurrent.loginTested ? t('server.test.okSignedIn') : t('server.test.okCertValid')) : explainReason(t, r.reason)}</div></div>
                  </li>
                );
              })}
            </ul>
          )}
          {suggestSmtp && (
            <div className="notice setup-hint" role="status">
              <p><Trans t={t} i18nKey={smtpGuess ? 'server.smtpHint.withGuess' : 'server.smtpHint.noGuess'} values={{ host: server.imapHost, guess: smtpGuess }} components={{ hl: <strong /> }} /></p>
              <button type="button" className="ghost" onClick={() => {
                setSmtpSame(false);
                if (smtpGuess) setSmtpHost(smtpGuess);
                if (provider) setSmtpMode(provider.smtpMode);
              }}>{smtpGuess ? t('server.smtpHint.useGuess', { guess: smtpGuess }) : t('server.smtpHint.enterDifferent')}</button>
            </div>
          )}
          {test && !testCurrent && <p className="muted small">{t('server.test.stale')}</p>}
        </fieldset>
        {provider?.savesSent && !savesSent && (
          <div className="notice setup-hint" role="status">
            <p>{t('server.savesSentHint.body', { name: provider.name })}</p>
            <button type="button" className="ghost" onClick={() => setSavesSent(true)}>{t('server.savesSentHint.turnOn')}</button>
          </div>
        )}
        {testCurrent && !testPassed && (
          <label className="check setup-skip">
            <input type="checkbox" checked={skipTest} onChange={(e) => setSkipKey(e.target.checked ? serverKey : null)} />
            <span>{t(`server.skip.${failedKey}`)}</span>
          </label>
        )}
        <div className="setup-actions"><button type="button" className="ghost" onClick={() => go(1)}>{t('common:back')}</button><button className="primary">{t('continue')}</button></div>
      </form>
    ));
  }

  if (step === 3) {
    return shell(t('domains.title'), (
      <form className="setup-form" onSubmit={submitDomains}>
        <p className="muted"><Trans t={t} i18nKey="domains.intro" values={{ host: server.imapHost }} components={{ hl: <strong /> }} /></p>
        <label>{t('domains.label')}<textarea rows={6} value={domainsText} onChange={(e) => setDomainsText(e.target.value)} autoFocus spellCheck={false} placeholder={'hostco.com\nclient-one.com'} /></label>
        {domains.length > 0 && <p className="muted small">{t('domains.count', { count: domains.length })}{badDomains.length ? t('domains.notValidSuffix', { list: badDomains.join(', ') }) : ''}</p>}
        <div className="setup-actions"><button type="button" className="ghost" onClick={() => go(2)}>{t('common:back')}</button><button className="primary">{t('continue')}</button></div>
      </form>
    ));
  }

  return shell(t('review.title'), (
    <>
      <dl className="setup-review">
        <dt>{t('review.company')}</dt><dd>{organisation}</dd>
        <dt>{t('review.administrator')}</dt><dd>{adminEmail.trim().toLowerCase()}</dd>
        <dt>{t('review.imap')}</dt><dd>{server.imapHost}:{server.imapPort} ({server.imapTls === 'tls' ? t('review.tls') : t('review.starttls')})</dd>
        <dt>{t('review.smtp')}</dt><dd>{server.smtpHost}:{server.smtpPort} ({server.smtpTls === 'tls' ? t('review.tls') : t('review.starttls')})</dd>
        <dt>{t('review.connectionTest')}</dt><dd className={testPassed ? '' : 'setup-failed'}>{testPassed ? t('review.testPassed') : t(`review.testFailed.${failedKey}`)}</dd>
        <dt>{t('review.sentMail')}</dt><dd>{savesSent ? t('review.sentByServer') : t('review.sentByApp')}</dd>
        <dt>{t('review.domains')}</dt><dd>{domains.join(', ')}</dd>
      </dl>
      <p className="muted small">{t('review.lockNote')}</p>
      <div className="setup-actions">
        <button type="button" className="ghost" onClick={() => go(3)} disabled={busy}>{t('common:back')}</button>
        <button type="button" className="primary" onClick={finish} disabled={busy}>{busy ? t('common:saving') : t('review.finish')}</button>
      </div>
    </>
  ));
}
