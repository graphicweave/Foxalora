import type { TFunction } from 'i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { EmailComposer, type Signature } from '../editor/composer/EmailComposer';
import { DEFAULT_TOOLBAR, type ToolbarItem } from '../editor/composer/Toolbar';
import { currentLocale } from '../i18n/language';
import { ImageStore } from '../editor/images';
import type { EmailOutput, QuotedOriginal } from '../editor/serialize';
import { withInlineSignatureImages } from '../editor/signature-images';
import { useConfirm } from '../ui/confirm-context';
import { Icon } from '../ui/icons';
import { usePrefs } from '../ui/prefs-context';
import { useToast } from '../ui/toast-context';
import RecipientInput from './RecipientInput';

export interface ComposeInit {
  title?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  /** Original message for replies and forwards; kept apart from the typed text. */
  quoted?: QuotedOriginal;
  /** Short notice shown above the editor (for example, attachments that are not forwarded). */
  note?: string;
  /** A saved draft being continued: its id (replaced on save, removed on send) and its body. */
  draftId?: string;
  initialHtml?: string;
}

const split = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
const AUTOSAVE_MS = 30_000;

// Mirrors the server's attachment limits (backend/src/mail/attachments.ts).
const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_TOTAL_BYTES = 20 * 1024 * 1024;
const fmtSize = (n: number, t: TFunction) =>
  n >= 1024 * 1024 ? t('size.mb', { n: (n / (1024 * 1024)).toFixed(1) }) : t('size.kb', { n: Math.max(1, Math.round(n / 1024)) });

interface AttachedFile { id: string; file: File }

/** Same custom button as the composer demo (FOX-051). */
const insertDate = (t: TFunction): ToolbarItem => ({
  id: 'insertDate',
  label: t('insertDate.label'),
  icon: <span style={{ fontSize: 12, fontWeight: 600 }}>{t('insertDate.icon')}</span>,
  run: ({ editor }) => editor.chain().focus().insertContent(new Date().toLocaleDateString(currentLocale(), { dateStyle: 'long' })).run(),
});

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * Compose window. Closing it never loses work (FOX-055): unsent changes are saved to the
 * Drafts folder, also every 30 seconds while writing. Only Discard throws a message away,
 * after a confirmation.
 */
export default function Compose({ init, onClose, onSent, onDraftSaved, signatures, defaultSignatureId }: {
  init: ComposeInit;
  onClose: () => void;
  onSent?: (sentCopy?: 'saved' | 'server' | 'no_folder' | 'failed') => void;
  onDraftSaved?: () => void;
  signatures?: Record<string, Signature>;
  defaultSignatureId?: string;
}) {
  const { t } = useTranslation('compose');
  const toast = useToast();
  const confirm = useConfirm();
  const { prefs } = usePrefs();
  const [to, setTo] = useState(init.to ?? '');
  const [cc, setCc] = useState(init.cc ?? '');
  const [bcc, setBcc] = useState(init.bcc ?? '');
  const [showCc, setShowCc] = useState(!!init.cc);
  const [showBcc, setShowBcc] = useState(!!init.bcc);
  const [subject, setSubject] = useState(init.subject ?? '');
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<'' | 'saving' | 'saved' | 'failed'>(init.draftId ? 'saved' : '');
  const images = useMemo(() => new ImageStore(), []);
  // Signature images travel as inline attachments of this message.
  const composerSignatures = useMemo(() => withInlineSignatureImages(signatures ?? {}, images), [signatures, images]);
  const output = useRef<EmailOutput | null>(null);
  const draftId = useRef(init.draftId);
  // What is already safe (saved, or untouched since opening). Until the user first types,
  // the baseline follows the editor, which reports its start-up content (signature included).
  const baseline = useRef<string | null>(null);
  const interacted = useRef(false);
  const saving = useRef<Promise<void> | null>(null);

  const snapshot = () => JSON.stringify([to, cc, bcc, subject, output.current?.html ?? '', files.map((f) => f.file.name + f.file.size)]);
  const dirty = () => baseline.current !== null && snapshot() !== baseline.current;

  function addFiles(incoming: File[]) {
    if (!incoming.length) return;
    interacted.current = true;
    const next = [...files];
    let total = next.reduce((s, f) => s + f.file.size, 0);
    for (const file of incoming) {
      if (next.length >= MAX_FILES) {
        toast('error', t('attach.limitCount', { max: MAX_FILES }));
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        toast('error', t('attach.fileTooBig', { name: file.name, size: fmtSize(file.size, t), max: fmtSize(MAX_FILE_BYTES, t) }));
        continue;
      }
      if (total + file.size > MAX_FILES_TOTAL_BYTES) {
        toast('error', t('attach.totalTooBig', { max: fmtSize(MAX_FILES_TOTAL_BYTES, t) }));
        continue;
      }
      total += file.size;
      next.push({ id: crypto.randomUUID(), file });
    }
    setFiles(next);
  }

  async function inlineImages(out: EmailOutput) {
    return Promise.all(
      out.contentIds.map(async (contentId) => {
        const img = images.get(contentId)!;
        return { contentId, filename: img.name, contentType: img.blob.type, data: await blobToBase64(img.blob) };
      }),
    );
  }

  async function saveDraft(): Promise<void> {
    if (saving.current) await saving.current; // one save at a time
    if (!dirty()) return;
    const out = output.current;
    const snap = snapshot();
    setStatus('saving');
    const run = (async () => {
      try {
        const res = await api.saveDraft({
          to: split(to), cc: split(cc), bcc: split(bcc), subject,
          text: out?.text ?? '', html: out?.html, inlineImages: out ? await inlineImages(out) : [],
          replaceId: draftId.current,
        });
        draftId.current = res.id;
        baseline.current = snap;
        setStatus('saved');
        onDraftSaved?.();
      } catch (e) {
        setStatus('failed');
        throw e;
      } finally {
        saving.current = null;
      }
    })();
    saving.current = run;
    return run;
  }

  // Latest saveDraft for the timer and the page-leave warning.
  const saveRef = useRef(saveDraft);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    saveRef.current = saveDraft;
    dirtyRef.current = dirty;
  });

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (dirtyRef.current()) saveRef.current().catch(() => undefined); // status shows the failure
    }, AUTOSAVE_MS);
    // COMP-016: the browser cannot wait for a save while the page closes, so warn instead.
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);

  /** Close = keep: unsaved changes go to Drafts first. */
  async function close() {
    if (sending) return;
    if (!dirty()) {
      onClose();
      return;
    }
    if (files.length) {
      const ok = await confirm({
        title: t('draft.filesNotSaved.title'),
        message: t('draft.filesNotSaved.message'),
        confirmLabel: t('common:close'),
        cancelLabel: t('draft.keepWriting'),
      });
      if (!ok) return;
    }
    try {
      await saveDraft();
      toast('success', t('draft.savedToast'));
      onClose();
    } catch (e) {
      const leave = await confirm({
        title: t('draft.saveFailed.title'),
        message: t('draft.saveFailed.message', { error: (e as Error).message }),
        confirmLabel: t('draft.saveFailed.closeAnyway'),
        cancelLabel: t('draft.keepWriting'),
        danger: true,
      });
      if (leave) onClose();
    }
  }

  async function discard() {
    if (!dirty() && !draftId.current) {
      onClose();
      return;
    }
    const ok = await confirm({
      title: t('draft.discard.title'),
      message: draftId.current ? t('draft.discard.messageSaved') : t('draft.discard.messageNew'),
      confirmLabel: t('draft.discard.confirm'),
      cancelLabel: t('draft.keepWriting'),
      danger: true,
    });
    if (!ok) return;
    if (draftId.current) await api.deleteDraft(draftId.current).catch(() => undefined);
    toast('info', t('draft.discardedToast'));
    onClose();
  }

  async function send(out: EmailOutput) {
    setErr('');
    const recipients = split(to);
    if (!recipients.length) {
      setErr(t('errors.noRecipient'));
      return;
    }
    setSending(true);
    try {
      if (saving.current) await saving.current.catch(() => undefined);
      const attachments = await Promise.all(
        files.map(async ({ file }) => ({ filename: file.name, contentType: file.type || 'application/octet-stream', data: await blobToBase64(file) })),
      );
      const res = await api.send({ to: recipients, cc: split(cc), bcc: split(bcc), subject, text: out.text, html: out.html, inlineImages: await inlineImages(out), attachments, draftId: draftId.current });
      onSent?.(res.sentCopy);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const attachItem = useMemo<ToolbarItem>(
    () => ({ id: 'attachFiles', label: t('attach.button', { max: fmtSize(MAX_FILE_BYTES, t) }), icon: Icon.paperclip, run: () => fileInput.current?.click() }),
    [t],
  );
  const toolbar = useMemo(() => [...DEFAULT_TOOLBAR, '|', insertDate(t), '|', attachItem], [attachItem, t]);

  const statusText = { '': '', saving: t('common:saving'), saved: t('status.saved'), failed: t('status.failed') }[status];
  const markInteracted = () => {
    interacted.current = true;
  };

  return (
    <div className="modal" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <section
        className="compose-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compose-title"
        // Inherited by the subject field and the message body; recipient fields opt out.
        spellCheck={prefs.spellCheck}
        onKeyDownCapture={markInteracted}
        onPasteCapture={markInteracted}
        onDropCapture={markInteracted}
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDrop={(e) => {
          // Images dropped into the text are handled by the editor (defaultPrevented);
          // everything else dropped on the window becomes an attachment.
          if (e.defaultPrevented || !e.dataTransfer.files.length) return;
          e.preventDefault();
          addFiles([...e.dataTransfer.files]);
        }}
      >
        <header className="compose-head">
          <h3 id="compose-title">{init.title ?? t('title')}</h3>
          <span className={`draft-status ${status}`} aria-live="polite">{statusText}</span>
          <button type="button" className="ghost icon" aria-label={t('closeButton.label')} data-tip={t('closeButton.tip')} onClick={close}>{Icon.x}</button>
        </header>

        <div className="compose-fields">
          <label className="compose-line">
            <span>{t('fields.to')}</span>
            <RecipientInput label={t('fields.to')} value={to} onChange={setTo} autoFocus={!init.to} />
            {!showCc && <button type="button" className="link" data-tip={t('fields.ccTip')} onClick={() => setShowCc(true)}>{t('fields.cc')}</button>}
            {!showBcc && <button type="button" className="link" data-tip={t('fields.bccTip')} onClick={() => setShowBcc(true)}>{t('fields.bcc')}</button>}
          </label>
          {showCc && (
            <label className="compose-line">
              <span>{t('fields.cc')}</span>
              <RecipientInput label={t('fields.cc')} value={cc} onChange={setCc} />
            </label>
          )}
          {showBcc && (
            <label className="compose-line">
              <span>{t('fields.bcc')}</span>
              <RecipientInput label={t('fields.bcc')} value={bcc} onChange={setBcc} />
            </label>
          )}
          <label className="compose-line">
            <span className="sr-only">{t('fields.subject')}</span>
            <input dir="auto" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={t('fields.subject')} maxLength={998} />
          </label>
        </div>

        {init.note && <p className="compose-note">{Icon.info}<span>{init.note}</span></p>}
        {err && <div className="error compose-error" role="alert">{err}</div>}

        {files.length > 0 && (
          <ul className="attach-list" aria-label={t('attach.listLabel')}>
            {files.map((f) => (
              <li key={f.id} className="attach-chip">
                {Icon.paperclip}
                <span className="attach-name" title={f.file.name}>{f.file.name}</span>
                <span className="attach-size">{fmtSize(f.file.size, t)}</span>
                <button type="button" className="ghost icon attach-remove" aria-label={t('attach.remove', { name: f.file.name })} onClick={() => setFiles((cur) => cur.filter((x) => x.id !== f.id))}>
                  {Icon.x}
                </button>
              </li>
            ))}
          </ul>
        )}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} aria-hidden="true" tabIndex={-1} />

        <EmailComposer
          initialContent={init.initialHtml}
          quoted={init.quoted}
          images={images}
          toolbar={toolbar}
          signatures={composerSignatures}
          // A continued draft already contains its signature.
          defaultSignatureId={init.initialHtml === undefined ? defaultSignatureId : undefined}
          sending={sending}
          onChange={(out) => {
            output.current = out;
            if (!interacted.current) baseline.current = JSON.stringify([to, cc, bcc, subject, out.html]);
          }}
          onSend={send}
          onDiscard={discard}
        />
      </section>
    </div>
  );
}

