import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Logo } from '../ui/icons';

export default function About({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('settings');
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);

  return (
    <div className="modal" onKeyDown={(e) => e.key === 'Escape' && onClose()} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog about" role="dialog" aria-modal="true" aria-labelledby="about-title">
        <button ref={close} type="button" className="icon-btn dialog-close" aria-label={t('common:close')} onClick={onClose}>{Icon.x}</button>
        <Logo size={48} className="brand" />
        <h2 id="about-title">{t('common:appName')}</h2>
        <p className="muted">{t('about.version')}</p>
        <p>{t('about.privacy')}</p>
        <p className="muted small">{t('about.licence')}</p>
      </section>
    </div>
  );
}
