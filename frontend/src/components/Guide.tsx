import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Logo } from '../ui/icons';

interface Step { target?: string; key: string }

// Plain words, one idea per step (text in guide.json). Targets are elements with a matching data-guide attribute.
const STEPS: Step[] = [
  { key: 'welcome' },
  { target: 'compose', key: 'compose' },
  { target: 'folders', key: 'folders' },
  { target: 'search', key: 'search' },
  { target: 'toolbar', key: 'toolbar' },
  { target: 'contacts', key: 'contacts' },
  { target: 'settings', key: 'settings' },
];

interface Box { left: number; top: number; width: number; height: number }

/** First-run guide with a highlight on each part of the screen. Escape or Skip ends it. */
export default function Guide({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('guide');
  const [i, setI] = useState(0);
  const [spot, setSpot] = useState<Box | null>(null);
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const step = STEPS[i];
  const last = i === STEPS.length - 1;

  useLayoutEffect(() => {
    const place = () => {
      const el = step.target ? document.querySelector<HTMLElement>(`[data-guide="${step.target}"]`) : null;
      const r = el?.getBoundingClientRect();
      // Hidden targets (for example the folder list on a phone) get a centred card instead.
      const visible = r && r.width > 0 && r.height > 0 && el!.offsetParent !== null;
      const box = visible ? { left: r!.left - 6, top: r!.top - 6, width: r!.width + 12, height: r!.height + 12 } : null;
      setSpot(box);
      const c = card.current;
      if (!c) return;
      const w = c.offsetWidth, h = c.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      if (!box || vw < 640) {
        setCardPos({ left: (vw - w) / 2, top: box && box.top > vh / 2 ? Math.max(12, box.top - h - 16) : Math.max(12, (vh - h) / 2) });
        return;
      }
      const right = box.left + box.width + 16;
      const left = right + w < vw ? right : box.left - w - 16 > 0 ? box.left - w - 16 : (vw - w) / 2;
      const top = Math.min(Math.max(12, box.top), vh - h - 12);
      setCardPos({ left, top: left === (vw - w) / 2 ? Math.min(box.top + box.height + 16, vh - h - 12) : top });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [step]);

  useEffect(() => {
    card.current?.querySelector<HTMLButtonElement>('[data-next]')?.focus();
  }, [i]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onDone();
    } else if (e.key === 'Tab') {
      const buttons = [...(card.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      const k = buttons.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      buttons[(k + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    }
  };

  return (
    <div className="guide-layer" onKeyDown={onKey}>
      {spot ? <div className="guide-spot" style={spot} aria-hidden="true" /> : <div className="guide-dim" aria-hidden="true" />}
      <div
        ref={card}
        className="guide-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-title"
        aria-describedby="guide-body"
        style={cardPos ?? { left: -9999, top: 0 }}
      >
        {i === 0 && <Logo size={40} className="brand" />}
        <p className="guide-count">{t('stepCount', { n: i + 1, total: STEPS.length })}</p>
        <h2 id="guide-title">{t(`steps.${step.key}.title`)}</h2>
        <p id="guide-body">{t(`steps.${step.key}.body`)}</p>
        <div className="guide-dots" aria-hidden="true">
          {STEPS.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}
        </div>
        <div className="guide-actions">
          <button type="button" className="link" onClick={onDone}>{last ? t('common:close') : t('skipTour')}</button>
          <span className="grow" />
          {i > 0 && <button type="button" className="ghost" onClick={() => setI(i - 1)}>{Icon.chevronLeft} {t('common:back')}</button>}
          <button type="button" className="primary" data-next onClick={() => (last ? onDone() : setI(i + 1))}>
            {last ? t('start') : i === 0 ? t('showMeAround') : t('next')}
          </button>
        </div>
      </div>
    </div>
  );
}
