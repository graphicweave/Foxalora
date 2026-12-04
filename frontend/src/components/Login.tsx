import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Icon, Logo } from '../ui/icons';

export default function Login({ onLogin }: { onLogin: (email: string) => void }) {
  const { t } = useTranslation('shell');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.login(email, password);
      setPassword(''); // do not keep the password in component state
      onLogin(r.email);
    } catch (err: any) {
      setError(err.message || t('login.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <form className="login" onSubmit={submit}>
        <div className="login-brand">
          <Logo size={44} className="brand" />
          <h1>{t('common:appName')}</h1>
          <p className="muted">{t('login.intro')}</p>
        </div>
        <label>
          {t('login.emailLabel')}
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus placeholder="you@example.com" />
        </label>
        <label>
          {t('login.passwordLabel')}
          <div className="password-field">
            <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <button type="button" className="icon-btn" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')} aria-pressed={showPassword}>
              {showPassword ? Icon.eyeOff : Icon.eye}
            </button>
          </div>
        </label>
        {error && <div className="notice error" role="alert">{Icon.alert}<span>{error}</span></div>}
        <button className="primary" disabled={busy}>{busy ? t('login.signingIn') : t('login.signIn')}</button>
        <p className="muted small">{t('login.forgotPassword')}</p>
      </form>
    </main>
  );
}
