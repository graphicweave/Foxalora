import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { api, MessageFull } from '../api';
import { avatarOf, displayName, formatAddr, fullDate } from '../mail/format';
import { Icon } from '../ui/icons';

// HTML-email safety. Layer 1: server-side DOMPurify.
// Layer 2: sandbox without allow-scripts/allow-same-origin (no scripts, no forms, opaque
//   origin) and a CSP with no network except data: images, so even a sanitizer bug cannot
//   phone home or load remote content.
// Layer 3 (FOX-045): the body is loaded from a separate render origin with a one-time link
//   (msg.renderUrl), so it never runs on the webmail's origin. The srcdoc frame below is the
//   fallback for installs without a render domain; the setup check reports that case.
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";
const SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

function wrap(html: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="color-scheme" content="light">
<base target="_blank">
<style>body{font:14px/1.5 system-ui,sans-serif;margin:16px 20px;color:#1a1a1a;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}a{color:#0b57d0}</style>
</head><body>${html}</body></html>`;
}

/** One opened message: header, sandboxed body and attachments. Flags live in the list item. */
export default function MessageView({ msg, flagged, onToggleFlag }: { msg: MessageFull; flagged: boolean; onToggleFlag: () => void }) {
  const { t } = useTranslation('mail');
  const sender = msg.from[0];
  const av = avatarOf(sender);
  // The server inlines referenced cid: images into the HTML as data: URIs (FOX-048);
  // what remains here are real attachments plus inline parts the body never references.
  const files = msg.attachments;

  return (
    <article className="message-card" aria-labelledby="msg-subject">
      <header className="msg-header">
        <div className="msg-title">
          <h2 id="msg-subject" dir="auto">{msg.subject || t('common:noSubject')}</h2>
          <button
            type="button"
            className={`icon-btn star ${flagged ? 'on' : ''}`}
            aria-pressed={flagged}
            aria-label={flagged ? t('message.removeStar') : t('message.star')}
            data-tip={flagged ? t('message.removeStar') : t('message.star')}
            onClick={onToggleFlag}
          >
            {Icon.star}
          </button>
        </div>
        <div className="sender">
          <span className="avatar" style={{ '--h': av.hue } as CSSProperties} aria-hidden="true">{av.letter}</span>
          <div className="sender-text">
            <div>
              <span className="sender-name" dir="auto">{displayName(sender)}</span>
              {sender?.name && <span className="sender-addr"> &lt;{sender.address}&gt;</span>}
            </div>
            <div className="recipients" dir="auto">
              {t('message.to', { list: msg.to.map(formatAddr).join(', ') || t('list.noRecipient') })}
              {msg.cc.length > 0 && <> · {t('message.cc', { list: msg.cc.map(formatAddr).join(', ') })}</>}
            </div>
          </div>
          {msg.date && <time dateTime={msg.date}>{fullDate(msg.date)}</time>}
        </div>
      </header>

      <div className="msg-content">
        {msg.renderUrl ? (
          <iframe key={msg.renderUrl} title={t('message.content')} sandbox={SANDBOX} src={msg.renderUrl} referrerPolicy="no-referrer" />
        ) : msg.html ? (
          <iframe title={t('message.content')} sandbox={SANDBOX} srcDoc={wrap(msg.html)} referrerPolicy="no-referrer" />
        ) : (
          <>
            {msg.htmlTooComplex && (
              <p className="msg-note" role="note">{t('message.tooComplex')}</p>
            )}
            <pre dir="auto">{msg.text}</pre>
          </>
        )}
      </div>

      {files.length > 0 && (
        <footer className="attachments" aria-label={t('message.attachments')}>
          {files.map((a) => (
            <a key={a.part} className="chip" href={api.attachmentUrl(msg.id, a.part)} download data-tip={t('message.downloadFile', { name: a.filename })}>
              {Icon.paperclip}
              <span className="ellipsis" dir="auto">{a.filename}</span>
              <small>{a.size < 1024 ? t('message.sizeB', { n: a.size }) : t('message.sizeKB', { n: Math.ceil(a.size / 1024) })}</small>
              {Icon.download}
            </a>
          ))}
        </footer>
      )}
    </article>
  );
}
