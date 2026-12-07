import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../ui/icons';

/** Asks for a folder name (new folder or rename). The server checks the name again. */
export default function FolderDialog({ title, hint, initial = '', confirmLabel, delimiter, onSubmit, onClose }: {
  title: string;
  hint?: string;
  initial?: string;
  confirmLabel: string;
  delimiter: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation('mail');
  const [name, setName] = useState(initial);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setErr(t('folderDialog.nameRequired'));
    if (/[*%"\\/]/.test(n) || (delimiter && n.includes(delimiter))) {
      return setErr(t('folderDialog.invalidChars', { chars: delimiter && delimiter !== '/' ? `"${delimiter}", ` : '' }));
    }
    setBusy(true);
    setErr('');
    try {
      await onSubmit(n);
    } catch (ex) {
      setErr((ex as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="modal" onKeyDown={(e) => e.key === 'Escape' && onClose()} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="dialog folder-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-dialog-title" onSubmit={submit}>
        <button type="button" className="icon-btn dialog-close" aria-label={t('common:close')} onClick={onClose}>{Icon.x}</button>
        <h2 id="folder-dialog-title" className="dialog-title">{title}</h2>
        {hint && <p className="muted small">{hint}</p>}
        <label className="field">
          {t('folderDialog.nameLabel')}
          <input ref={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} dir="auto" placeholder={t('folderDialog.namePlaceholder')} />
        </label>
        {err && <div className="notice error" role="alert">{Icon.alert}<span>{err}</span></div>}
        <div className="form-actions">
          <button type="button" className="ghost" onClick={onClose}>{t('common:cancel')}</button>
          <button className="primary" disabled={busy}>{busy ? t('common:saving') : confirmLabel}</button>
        </div>
      </form>
    </div>
  );
}
