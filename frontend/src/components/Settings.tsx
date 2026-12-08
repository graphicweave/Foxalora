import type { JSONContent } from '@tiptap/core';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Preferences, type SignatureRecord } from '../api';
import { serializeEmail } from '../editor/serialize';
import { LANGUAGES, isLanguage } from '../i18n/language';
import { Icon } from '../ui/icons';
import { usePrefs } from '../ui/prefs-context';
import { useConfirm } from '../ui/confirm-context';
import { useToast } from '../ui/toast-context';
import { countImages } from '../editor/signature-images';
import SignatureEditor from './SignatureEditor';

type Section = 'general' | 'appearance' | 'signatures';

const SECTIONS: { id: Section; icon: ReactNode }[] = [
  { id: 'general', icon: Icon.user },
  { id: 'appearance', icon: Icon.palette },
  { id: 'signatures', icon: Icon.pen },
];

// Intl.supportedValuesOf is newer than the TypeScript lib this project targets.
const TIME_ZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
const BROWSER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

export default function Settings({ email, signatures, onSignaturesChanged, onAbout, onGuide }: {
  email: string;
  signatures: SignatureRecord[];
  onSignaturesChanged: () => void;
  onAbout: () => void;
  onGuide: () => void;
}) {
  const { t } = useTranslation('settings');
  const [section, setSection] = useState<Section>('general');
  const [open, setOpen] = useState(false); // phones: section list or section content

  return (
    <main id="main" tabIndex={-1} className={`settings-view ${open ? 'has-detail' : ''}`}>
      <nav className="list settings-nav" aria-label={t('nav.sections')}>
        <div className="pane-head"><h1 className="pane-title">{t('nav.title')}</h1></div>
        <ul className="section-list">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button type="button" className={`section-btn ${section === s.id ? 'active' : ''}`} aria-current={section === s.id ? 'page' : undefined} onClick={() => { setSection(s.id); setOpen(true); }}>
                {s.icon}
                <span><strong>{t(`sections.${s.id}.label`)}</strong><small>{t(`sections.${s.id}.hint`)}</small></span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="link about-link" onClick={onAbout}>{Icon.info} {t('nav.about')}</button>
      </nav>
      <section className="reader settings-body" aria-labelledby="settings-title">
        <div className="pane-head toolbar">
          <button type="button" className="icon-btn only-mobile" aria-label={t('nav.back')} onClick={() => setOpen(false)}>{Icon.back}</button>
          <h2 id="settings-title" className="pane-title">{t(`sections.${section}.label`)}</h2>
        </div>
        <div className="reader-body">
          <div className="settings-content">
            {section === 'general' && <General email={email} onGuide={onGuide} />}
            {section === 'appearance' && <Appearance />}
            {section === 'signatures' && <Signatures signatures={signatures} onChanged={onSignaturesChanged} />}
          </div>
        </div>
      </section>
    </main>
  );
}

/** Saves a preference and reports the outcome. */
function useSave() {
  const { save } = usePrefs();
  const toast = useToast();
  const { t } = useTranslation('settings');
  return async (change: Partial<Preferences>, done = t('common:saved')) => {
    try {
      await save(change);
      toast('success', done);
      return true;
    } catch (e) {
      toast('error', (e as Error).message);
      return false;
    }
  };
}

function General({ email, onGuide }: { email: string; onGuide: () => void }) {
  const { t } = useTranslation('settings');
  const { prefs, reset } = usePrefs();
  const toast = useToast();
  const confirm = useConfirm();
  const save = useSave();
  const [name, setName] = useState(prefs.displayName);
  const [nameErr, setNameErr] = useState('');
  const [synced, setSynced] = useState(prefs.displayName);
  // Preferences can arrive after this section opened (first load) or be reset.
  if (prefs.displayName !== synced) {
    setSynced(prefs.displayName);
    setName(prefs.displayName);
  }

  async function saveName(e: FormEvent) {
    e.preventDefault();
    if (/[<>"]/.test(name)) {
      setNameErr(t('general.name.invalid'));
      return;
    }
    setNameErr('');
    await save({ displayName: name.trim() }, t('general.name.saved'));
  }

  return (
    <>
      <form className="setting-card" onSubmit={saveName}>
        <h3>{t('general.name.title')}</h3>
        <p className="muted small">{t('general.name.hint')}</p>
        <div className="inline-field">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} aria-label={t('general.name.title')} placeholder={t('general.name.placeholder')} dir="auto" />
          <button className="primary" disabled={name.trim() === prefs.displayName}>{t('common:save')}</button>
        </div>
        {nameErr && <div className="notice error" role="alert">{Icon.alert}<span>{nameErr}</span></div>}
        <p className="preview-line">
          <span className="muted small">{t('general.name.recipientsSee')}</span> <strong dir="auto">{name.trim() ? `${name.trim()} <${email}>` : email}</strong>
        </p>
      </form>

      <div className="setting-card">
        <h3><label htmlFor="lang">{t('general.language.title')}</label></h3>
        <p className="muted small">{t('general.language.hint')}</p>
        <select id="lang" value={prefs.language} onChange={(e) => isLanguage(e.target.value) && save({ language: e.target.value }, t('general.language.saved'))}>
          {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
        </select>
      </div>

      <div className="setting-card">
        <h3><label htmlFor="tz">{t('general.timeZone.title')}</label></h3>
        <p className="muted small">{t('general.timeZone.hint')}</p>
        <select id="tz" value={prefs.timeZone} onChange={(e) => save({ timeZone: e.target.value }, t('general.timeZone.saved'))}>
          <option value="auto">{t('general.timeZone.automatic', { zone: BROWSER_TZ })}</option>
          {TIME_ZONES.map((tz) => <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>)}
        </select>
      </div>

      <div className="setting-card">
        <h3>{t('general.suggestions.title')}</h3>
        <p className="muted small">{t('general.suggestions.hint')}</p>
        <label className="checkbox">
          <input type="checkbox" checked={prefs.rememberRecipients} onChange={(e) => save({ rememberRecipients: e.target.checked }, e.target.checked ? t('general.suggestions.enabled') : t('general.suggestions.disabled'))} />
          {t('general.suggestions.remember')}
        </label>
        <button
          type="button"
          className="ghost"
          onClick={async () => {
            if (!(await confirm({ title: t('general.suggestions.clearTitle'), message: t('general.suggestions.clearMessage'), confirmLabel: t('general.suggestions.clearConfirm'), danger: true }))) return;
            try {
              await api.clearRecent();
              toast('success', t('general.suggestions.cleared'));
            } catch (e) {
              toast('error', (e as Error).message);
            }
          }}
        >
          {t('general.suggestions.clear')}
        </button>
      </div>

      <div className="setting-card">
        <h3>{t('general.guide.title')}</h3>
        <p className="muted small">{t('general.guide.hint')}</p>
        <button type="button" className="ghost" onClick={onGuide}>{t('general.guide.show')}</button>
      </div>

      <div className="setting-card">
        <h3>{t('general.reset.title')}</h3>
        <p className="muted small">{t('general.reset.hint')}</p>
        <button
          type="button"
          className="ghost danger-text"
          onClick={async () => {
            if (!(await confirm({ title: t('general.reset.confirmTitle'), message: t('general.reset.confirmMessage'), confirmLabel: t('general.reset.confirmLabel'), danger: true }))) return;
            try {
              await reset();
              toast('success', t('general.reset.done'));
            } catch (e) {
              toast('error', (e as Error).message);
            }
          }}
        >
          {t('general.reset.button')}
        </button>
      </div>
    </>
  );
}

function Choice<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: { value: T; label: string; hint: string; preview?: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="choices" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <label key={o.value} className={`choice ${value === o.value ? 'checked' : ''}`}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.preview}
          <strong>{o.label}</strong>
          <small className="muted">{o.hint}</small>
        </label>
      ))}
    </div>
  );
}

function Appearance() {
  const { t } = useTranslation('settings');
  const { prefs } = usePrefs();
  const save = useSave();
  return (
    <>
      <div className="setting-card">
        <h3>{t('appearance.theme.title')}</h3>
        <Choice
          name={t('appearance.theme.title')}
          value={prefs.theme}
          onChange={(theme) => save({ theme }, t('appearance.theme.saved'))}
          options={[
            { value: 'system', label: t('appearance.theme.system'), hint: t('appearance.theme.systemHint'), preview: <span className="swatch system" aria-hidden="true" /> },
            { value: 'light', label: t('appearance.theme.light'), hint: t('appearance.theme.lightHint'), preview: <span className="swatch light" aria-hidden="true" /> },
            { value: 'dark', label: t('appearance.theme.dark'), hint: t('appearance.theme.darkHint'), preview: <span className="swatch dark" aria-hidden="true" /> },
          ]}
        />
      </div>
      <div className="setting-card">
        <h3>{t('appearance.density.title')}</h3>
        <Choice
          name={t('appearance.density.label')}
          value={prefs.density}
          onChange={(density) => save({ density }, t('appearance.density.saved'))}
          options={[
            { value: 'comfortable', label: t('appearance.density.comfortable'), hint: t('appearance.density.comfortableHint') },
            { value: 'compact', label: t('appearance.density.compact'), hint: t('appearance.density.compactHint') },
          ]}
        />
      </div>
    </>
  );
}

const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
const previewText = (doc: JSONContent) => serializeEmail(doc).text.trim();

function Signatures({ signatures, onChanged }: { signatures: SignatureRecord[]; onChanged: () => void }) {
  const { t } = useTranslation('settings');
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<(Omit<SignatureRecord, 'id'> & { id?: string }) | null>(null);

  async function run(action: () => Promise<unknown>, done: string) {
    try {
      await action();
      toast('success', done);
      onChanged();
      return true;
    } catch (e) {
      toast('error', (e as Error).message);
      return false;
    }
  }

  if (editing) return <SignatureForm initial={editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />;

  return (
    <div className="setting-card">
      <div className="card-head">
        <div>
          <h3>{t('signatures.title')}</h3>
          <p className="muted small">{t('signatures.hint')}</p>
        </div>
        <button type="button" className="primary with-icon" onClick={() => setEditing({ name: signatures.length ? '' : t('signatures.defaultName'), content: EMPTY_DOC, isDefault: !signatures.length })}>
          {Icon.plus} {t('signatures.new')}
        </button>
      </div>
      {signatures.length === 0 ? (
        <div className="empty small-empty">{Icon.pen}<strong>{t('signatures.empty')}</strong></div>
      ) : (
        <ul className="signature-list">
          {signatures.map((s) => (
            <li key={s.id} className="signature-item">
              <div className="signature-text">
                <strong dir="auto">{s.name}</strong>
                {s.isDefault && <span className="badge-soft">{t('signatures.default')}</span>}
                <p className="muted small signature-preview" dir="auto">{previewText(s.content) || (countImages(s.content) ? '' : t('signatures.emptyPreview'))}</p>
                {countImages(s.content) > 0 && <p className="muted small">{Icon.paperclip} {t('signatures.images', { count: countImages(s.content) })}</p>}
              </div>
              <div className="row-actions">
                {!s.isDefault && <button type="button" className="link" onClick={() => run(() => api.updateSignature(s.id, { name: s.name, content: s.content, isDefault: true }), t('signatures.madeDefault', { name: s.name }))}>{t('signatures.makeDefault')}</button>}
                <button type="button" className="link" onClick={() => setEditing(s)}>{t('common:edit')}</button>
                <button
                  type="button"
                  className="link danger-text"
                  onClick={async () => (await confirm({ title: t('signatures.deleteTitle', { name: s.name }), message: t('signatures.deleteMessage'), confirmLabel: t('signatures.deleteConfirm'), danger: true })) && run(() => api.deleteSignature(s.id), t('signatures.deleted'))}
                >
                  {t('common:delete')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SignatureForm({ initial, onCancel, onSaved }: { initial: Omit<SignatureRecord, 'id'> & { id?: string }; onCancel: () => void; onSaved: () => void }) {
  const { t } = useTranslation('settings');
  const toast = useToast();
  const [name, setName] = useState(initial.name);
  const [isDefault, setIsDefault] = useState(initial.isDefault);
  const [content, setContent] = useState<JSONContent>(initial.content);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const start = useMemo(() => initial.content, [initial.content]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setErr(t('signatures.form.nameRequired'));
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const body = { name: name.trim(), content, isDefault };
      if (initial.id) await api.updateSignature(initial.id, body);
      else await api.createSignature(body);
      toast('success', t('signatures.form.saved'));
      onSaved();
    } catch (ex) {
      setErr((ex as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="setting-card" onSubmit={submit}>
      <h3>{initial.id ? t('signatures.form.editTitle') : t('signatures.form.newTitle')}</h3>
      <label className="field">
        {t('signatures.form.name')}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder={t('signatures.form.namePlaceholder')} autoFocus dir="auto" />
      </label>
      <div className="field">
        <span id="sig-label">{t('signatures.form.signature')}</span>
        <SignatureEditor initial={start} onChange={setContent} />
        <small className="muted">{t('signatures.form.contentHint')}</small>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
        {t('signatures.form.makeDefault')}
      </label>
      {err && <div className="notice error" role="alert">{Icon.alert}<span>{err}</span></div>}
      <div className="form-actions">
        <button type="button" className="ghost" onClick={onCancel}>{t('common:cancel')}</button>
        <button className="primary" disabled={busy}>{busy ? t('common:saving') : t('signatures.form.save')}</button>
      </div>
    </form>
  );
}
