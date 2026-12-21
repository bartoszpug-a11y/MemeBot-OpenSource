import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ExternalLink, Inbox, X } from 'lucide-react';
import type { Chain, TokenStatus } from '../types';
import { CHAIN_SHORT, fmtPct, fmtUsd, pnlColor } from '../lib/format';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- layout ---------- */

export function Card({
  title,
  icon,
  actions,
  children,
  className,
  bodyClass,
}: {
  title?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section className={cx('min-w-0 rounded-xl border border-line bg-panel/80 backdrop-blur-sm', className)}>
      {(title || actions) && (
        <header className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 sm:px-4">
          <h2 className="flex min-w-0 items-center gap-2 text-[13px] font-semibold tracking-wide text-fg">
            {icon && <span className="text-muted">{icon}</span>}
            <span className="truncate">{title}</span>
          </h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('min-w-0', bodyClass ?? 'p-3 sm:p-4')}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3 sm:mb-4">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight sm:text-xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ---------- buttons ---------- */

type Variant = 'primary' | 'ghost' | 'danger' | 'success' | 'outline' | 'warn';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-[#0a0d1f] hover:bg-[#93a0ff] font-semibold',
  ghost: 'text-muted hover:text-fg hover:bg-panel-3',
  danger: 'bg-down text-white hover:bg-[#ff5a70] font-semibold shadow-[0_0_0_1px_rgba(246,70,93,.4),0_8px_24px_-8px_rgba(246,70,93,.6)]',
  success: 'bg-up text-[#04140d] hover:bg-[#22dd97] font-semibold',
  outline: 'border border-line-2 bg-panel-2 text-fg hover:border-dim hover:bg-panel-3',
  warn: 'bg-warn text-[#1a1400] hover:bg-[#ffcb2e] font-semibold',
};

export function Button({
  variant = 'outline',
  size = 'md',
  className,
  children,
  loading,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }) {
  const sizes = {
    sm: 'h-9 min-w-9 px-2.5 text-[12px] md:h-8 md:min-w-8',
    md: 'h-11 min-w-11 px-3.5 text-[13px] md:h-9 md:min-w-9',
    lg: 'h-12 min-w-12 px-5 text-sm',
  };
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex select-none items-center justify-center gap-1.5 rounded-lg whitespace-nowrap transition-colors duration-150 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant],
        sizes[size],
        className,
      )}
    >
      {loading && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

/* ---------- badges ---------- */

type Tone = 'up' | 'down' | 'warn' | 'accent' | 'muted';
const TONES: Record<Tone, string> = {
  up: 'bg-up-soft/70 text-up border-up/25',
  down: 'bg-down-soft/70 text-down border-down/25',
  warn: 'bg-warn-soft/70 text-warn border-warn/25',
  accent: 'bg-accent-soft/70 text-accent border-accent/25',
  muted: 'bg-panel-3 text-muted border-line-2',
};

export function Badge({ tone = 'muted', children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cx('inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium leading-none whitespace-nowrap', TONES[tone], className)}
    >
      {children}
    </span>
  );
}

const CHAIN_COLOR: Record<Chain, string> = {
  solana: 'text-[#b18cff] bg-[#1e1538] border-[#3b2a6b]',
  base: 'text-[#6ea8ff] bg-[#0f1d3a] border-[#1f3a6e]',
  ethereum: 'text-[#a9b4d6] bg-[#161b2b] border-[#2b3350]',
  bsc: 'text-[#f3c442] bg-[#2a220b] border-[#4f4113]',
};

export function ChainBadge({ chain, className }: { chain: Chain; className?: string }) {
  return (
    <span className={cx('inline-flex h-5 items-center rounded-md border px-1.5 text-[10px] font-semibold tracking-wide', CHAIN_COLOR[chain], className)}>
      {CHAIN_SHORT[chain]}
    </span>
  );
}

export const scoreTone = (s: number | null | undefined): Tone =>
  s === null || s === undefined ? 'muted' : s >= 70 ? 'up' : s >= 45 ? 'warn' : 'down';

export function ScoreBadge({ score, title, className }: { score: number | null | undefined; title?: string; className?: string }) {
  return (
    <Badge tone={scoreTone(score)} title={title} className={cx('num min-w-8 justify-center', className)}>
      {score === null || score === undefined ? '—' : Math.round(score)}
    </Badge>
  );
}

const STATUS_META: Record<TokenStatus, { label: string; tone: Tone }> = {
  new: { label: 'Nowy', tone: 'accent' },
  analyzing: { label: 'Analiza', tone: 'muted' },
  rejected: { label: 'Odrzucony', tone: 'down' },
  watch: { label: 'Obserwacja', tone: 'warn' },
  bought: { label: 'Kupiony', tone: 'up' },
};
export const STATUS_LABEL = Object.fromEntries(Object.entries(STATUS_META).map(([k, v]) => [k, v.label])) as Record<TokenStatus, string>;

export function StatusBadge({ status, reason }: { status: TokenStatus; reason?: string }) {
  const m = STATUS_META[status];
  const badge = (
    <Badge tone={m.tone}>
      {status === 'analyzing' && <span className="size-1.5 animate-pulse-dot rounded-full bg-current" />}
      {m.label}
    </Badge>
  );
  if (!reason) return badge;
  return <Tip content={reason}>{badge}</Tip>;
}

/* ---------- numbers ---------- */

export function Pnl({ usd, pct, className, size = 'sm' }: { usd?: number | null; pct?: number | null; className?: string; size?: 'sm' | 'lg' }) {
  const v = usd ?? pct ?? 0;
  return (
    <span className={cx('num inline-flex flex-col leading-tight', pnlColor(v), className)}>
      {usd !== undefined && <span className={size === 'lg' ? 'text-base font-semibold' : ''}>{fmtUsd(usd, { sign: true })}</span>}
      {pct !== undefined && <span className={cx(usd !== undefined && 'text-[11px] opacity-80')}>{fmtPct(pct)}</span>}
    </span>
  );
}

export function PctText({ v, className }: { v: number | null | undefined; className?: string }) {
  return <span className={cx('num', pnlColor(v), className)}>{fmtPct(v)}</span>;
}

/** Flashes green/red background when `value` changes. */
export function Flash({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  const prev = useRef(value);
  const [dir, setDir] = useState<'up' | 'down' | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const p = prev.current;
    prev.current = value;
    if (typeof p === 'number' && typeof value === 'number' && p !== value) {
      setDir(value > p ? 'up' : 'down');
      setN((x) => x + 1);
    }
  }, [value]);
  return (
    <span
      key={n}
      className={cx('-mx-1 rounded px-1', dir === 'up' && 'animate-flash-up', dir === 'down' && 'animate-flash-down', className)}
    >
      {children}
    </span>
  );
}

/* ---------- feedback ---------- */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className ?? 'h-4 w-full')} />;
}

export function SkeletonRows({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx('space-y-2', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function Empty({ title, hint, icon }: { title: string; hint?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center animate-fade-in">
      <div className="grid size-10 place-items-center rounded-full border border-line-2 bg-panel-2 text-dim">{icon ?? <Inbox size={18} />}</div>
      <p className="text-[13px] font-medium text-fg/90">{title}</p>
      {hint && <p className="max-w-sm text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

export function ErrorNote({ error, onRetry }: { error: string | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-down/30 bg-down-soft/40 px-3 py-2 text-[12px] text-[#ffb3bd]">
      <AlertTriangle size={14} className="shrink-0" />
      <span className="min-w-0 flex-1">{error}</span>
      {onRetry && (
        <button className="min-h-9 rounded-md px-2 font-medium underline underline-offset-2" onClick={onRetry}>
          Ponów
        </button>
      )}
    </div>
  );
}

/* ---------- overlays ---------- */

// Ref-counted: nested/overlapping overlays can never leave the page locked after they close.
let scrollLocks = 0;
function useLockScroll(active: boolean) {
  useEffect(() => {
    if (!active) return;
    scrollLocks++;
    document.documentElement.setAttribute('data-scroll-lock', '');
    return () => {
      scrollLocks = Math.max(0, scrollLocks - 1);
      if (!scrollLocks) document.documentElement.removeAttribute('data-scroll-lock');
    };
  }, [active]);
}

function useEsc(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active, onClose]);
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  tone,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  tone?: 'danger';
}) {
  useLockScroll(open);
  useEsc(open, onClose);
  const id = useId();
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div
        className={cx(
          'relative w-full max-w-md rounded-t-2xl border bg-panel-2 pb-safe shadow-2xl animate-slide-up sm:rounded-2xl sm:pb-0',
          tone === 'danger' ? 'border-down/40' : 'border-line-2',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h3 id={id} className={cx('text-[15px] font-semibold', tone === 'danger' && 'text-down')}>
            {title}
          </h3>
          <button aria-label="Zamknij" onClick={onClose} className="grid size-11 place-items-center rounded-lg text-muted hover:bg-panel-3 hover:text-fg md:size-9">
            <X size={18} />
          </button>
        </div>
        <div className="max-h-[70dvh] overflow-y-auto px-4 py-4 text-[13px]">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useLockScroll(open);
  useEsc(open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={label}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <div
        className={cx(
          'absolute flex flex-col overflow-hidden border-line-2 bg-panel shadow-2xl',
          'inset-x-0 bottom-0 top-[max(env(safe-area-inset-top),2.5rem)] rounded-t-2xl border-t animate-slide-up',
          'md:inset-y-0 md:right-0 md:left-auto md:top-0 md:w-[560px] md:rounded-none md:border-l md:border-t-0 md:animate-slide-left',
        )}
      >
        <button
          aria-label="Zamknij"
          onClick={onClose}
          className="absolute right-2 top-2 z-10 grid size-11 place-items-center rounded-lg text-muted hover:bg-panel-3 hover:text-fg md:size-9"
        >
          <X size={18} />
        </button>
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-2 md:hidden" />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Hover/focus/tap tooltip. */
export function Tip({ content, children, className }: { content: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const below = r.top < 90;
    setPos({ x: Math.min(Math.max(r.left + r.width / 2, 140), window.innerWidth - 140), y: below ? r.bottom + 6 : r.top - 6, below });
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [open]);
  return (
    <span
      ref={ref}
      tabIndex={0}
      className={cx('inline-flex cursor-help outline-none', className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={(e) => {
        e.stopPropagation();
        setOpen((o) => !o);
      }}
    >
      {children}
      {open &&
        pos &&
        createPortal(
          <span
            role="tooltip"
            style={{ left: pos.x, top: pos.y, transform: `translate(-50%, ${pos.below ? '0' : '-100%'})` }}
            className="pointer-events-none fixed z-[80] max-w-[260px] rounded-lg border border-line-2 bg-panel-3 px-2.5 py-1.5 text-[12px] leading-snug text-fg shadow-xl animate-fade-in"
          >
            {content}
          </span>,
          document.body,
        )}
    </span>
  );
}

/* ---------- inputs ---------- */

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex min-h-11 items-center md:min-h-8 disabled:opacity-50"
    >
      <span className={cx('relative block h-6 w-10 shrink-0 rounded-full border transition-colors', checked ? 'border-up/50 bg-up/80' : 'border-line-2 bg-panel-3')}>
        <span
          className={cx(
            'absolute left-0 top-0.5 size-[18px] rounded-full bg-white shadow transition-transform duration-200',
            checked ? 'translate-x-[18px]' : 'translate-x-0.5',
          )}
        />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  size = 'md',
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div className={cx('inline-flex rounded-lg border border-line-2 bg-panel-2 p-0.5', className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-md px-2.5 text-[12px] font-medium transition-colors',
            size === 'sm' ? 'h-9 md:h-7' : 'h-10 md:h-8',
            value === o.value ? 'bg-panel-3 text-fg shadow-[inset_0_0_0_1px_#2b3542]' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const inputCls =
  'h-11 w-full min-w-0 rounded-lg border border-line-2 bg-panel-2 px-3 text-[13px] text-fg placeholder:text-dim outline-none transition-colors focus:border-accent/70 md:h-9';

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('flex min-w-0 flex-col gap-1', className)}>
      <span className="text-[12px] font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-dim">{hint}</span>}
    </label>
  );
}

/* ---------- misc ---------- */

export function ExtLink({ href, children, title, className }: { href?: string; children: ReactNode; title?: string; className?: string }) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      aria-label={title}
      onClick={(e) => e.stopPropagation()}
      className={cx(
        'inline-grid size-9 place-items-center rounded-md text-muted transition-colors hover:bg-panel-3 hover:text-fg md:size-7',
        className,
      )}
    >
      {children}
    </a>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
      {children}
      <ExternalLink size={12} />
    </a>
  );
}

const GRADS = [
  'from-[#7c8cff] to-[#16c784]',
  'from-[#f6465d] to-[#f0b90b]',
  'from-[#b18cff] to-[#6ea8ff]',
  'from-[#16c784] to-[#0ea5e9]',
  'from-[#f0b90b] to-[#f97316]',
  'from-[#ec4899] to-[#7c8cff]',
];

export function TokenIcon({ src, symbol, size = 28 }: { src?: string; symbol: string; size?: number }) {
  const [err, setErr] = useState(false);
  const h = [...symbol].reduce((a, c) => a + c.charCodeAt(0), 0);
  const style = { width: size, height: size };
  if (src && !err) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setErr(true)}
        style={style}
        className="shrink-0 rounded-full border border-line-2 bg-panel-3 object-cover"
      />
    );
  }
  return (
    <span
      style={style}
      className={cx('grid shrink-0 place-items-center rounded-full bg-gradient-to-br text-[10px] font-bold text-white/95', GRADS[h % GRADS.length])}
    >
      {symbol.replace(/^\$/, '').slice(0, 2).toUpperCase() || '?'}
    </span>
  );
}

export function Bar({ value, max = 100, tone, className }: { value: number; max?: number; tone?: Tone; className?: string }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  const color = { up: 'bg-up', down: 'bg-down', warn: 'bg-warn', accent: 'bg-accent', muted: 'bg-dim' }[tone ?? 'accent'];
  return (
    <div className={cx('h-1.5 w-full overflow-hidden rounded-full bg-panel-3', className)}>
      <div className={cx('h-full rounded-full transition-[width] duration-500', color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cx('min-w-0 rounded-lg border border-line bg-panel-2/60 px-3 py-2', className)}>
      <div className="truncate text-[11px] text-muted">{label}</div>
      <div className="num break-words text-[14px] font-semibold leading-snug">{value}</div>
      {sub && <div className="truncate text-[11px] text-dim">{sub}</div>}
    </div>
  );
}

/** X (Twitter) logo – lucide no longer ships brand icons. */
export function XLogo({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
