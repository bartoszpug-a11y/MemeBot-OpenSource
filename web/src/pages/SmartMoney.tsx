import { useMemo, useState, type FormEvent } from 'react';
import { Activity, Plus, Trash2, Wallet } from 'lucide-react';
import type { SmartActivity, TrackedWallet } from '../types';
import { api, errMsg } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { useNow, usePoll } from '../lib/hooks';
import { explorerAddressUrl, fmtNum, fmtUsd, shortAddr, timeAgo } from '../lib/format';
import { Badge, Button, Card, cx, Empty, ErrorNote, inputCls, Modal, PageHeader, SkeletonRows } from '../components/ui';
import { TokenDrawer } from '../components/token/TokenDetail';

const actKey = (a: SmartActivity) => `${a.time}:${a.wallet}:${a.mint}:${a.side}`;

function AddWallet({ onAdded }: { onAdded: (w: TrackedWallet) => void }) {
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const a = address.trim();
    if (!a) return;
    setBusy(true);
    try {
      const w = await api.addWallet(a, label.trim() || undefined);
      onAdded(w);
      setAddress('');
      setLabel('');
      toast({ level: 'success', title: 'Dodano portfel', message: w.label || shortAddr(w.address) });
    } catch (err) {
      toast({ level: 'error', title: 'Nie udało się dodać portfela', message: errMsg(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-2 border-b border-line p-3 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
      <input className={inputCls} placeholder="Adres portfela (Solana)" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Adres portfela" autoComplete="off" spellCheck={false} />
      <input className={inputCls} placeholder="Etykieta (opcjonalnie)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Etykieta" />
      <Button type="submit" variant="primary" loading={busy} disabled={!address.trim()}>
        <Plus size={15} /> Dodaj
      </Button>
    </form>
  );
}

export default function SmartMoney() {
  const live = useStore((s) => s.smart);
  const setSmart = useStore((s) => s.setSmart);
  const [wallets, setWallets] = useState<TrackedWallet[] | null>(null);
  const [remove, setRemove] = useState<TrackedWallet | null>(null);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<{ chain: 'solana'; address: string } | null>(null);
  const now = useNow(10000);

  const { error, loading, reload } = usePoll(() => api.smartMoney(), 30000, [], (d) => {
    setWallets(d.wallets);
    setSmart(d.activity);
  });

  // dedupe REST + WS activity
  const activity = useMemo(() => {
    const seen = new Set<string>();
    return live.filter((a) => (seen.has(actKey(a)) ? false : (seen.add(actKey(a)), true))).sort((a, b) => b.time - a.time);
  }, [live]);

  const doRemove = async () => {
    if (!remove) return;
    setBusy(true);
    try {
      await api.removeWallet(remove.address);
      setWallets((w) => (w ?? []).filter((x) => x.address !== remove.address));
      toast({ level: 'success', title: 'Usunięto portfel' });
      setRemove(null);
    } catch (e) {
      toast({ level: 'error', title: 'Nie udało się usunąć', message: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  const sortedWallets = useMemo(() => [...(wallets ?? [])].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0)), [wallets]);

  return (
    <div>
      <PageHeader title="Smart money" subtitle="Śledzone portfele i ich bieżące transakcje" />
      <ErrorNote error={error} onRetry={reload} />
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card title={`Śledzone portfele${wallets ? ` (${wallets.length})` : ''}`} icon={<Wallet size={15} />} bodyClass="p-0">
          <AddWallet onAdded={(w) => setWallets((ws) => [w, ...(ws ?? []).filter((x) => x.address !== w.address)])} />
          {loading && !wallets ? (
            <SkeletonRows rows={4} className="p-3" />
          ) : sortedWallets.length === 0 ? (
            <Empty title="Brak śledzonych portfeli" hint="Dodaj adres powyżej – bot będzie reagował na ich zakupy." />
          ) : (
            <ul className="divide-y divide-line">
              {sortedWallets.map((w) => (
                <li key={w.address} className="flex items-center gap-3 px-3 py-2.5 animate-fade-in">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{w.label || shortAddr(w.address)}</span>
                      <Badge tone={w.source === 'auto' ? 'accent' : 'muted'}>{w.source === 'auto' ? 'auto' : 'ręczny'}</Badge>
                    </div>
                    <div className="num flex flex-wrap gap-x-2 text-[11px] text-muted">
                      <a href={explorerAddressUrl('solana', w.address)} target="_blank" rel="noopener noreferrer" className="hover:text-fg">
                        {shortAddr(w.address, 5)}
                      </a>
                      <span>{fmtNum(w.trades)} transakcji</span>
                      <span>aktywny {timeAgo(w.lastActive, now)}</span>
                    </div>
                    {w.note && <p className="truncate text-[11px] text-dim">{w.note}</p>}
                  </div>
                  <Button size="sm" variant="ghost" aria-label={`Usuń ${w.label || w.address}`} onClick={() => setRemove(w)} className="hover:text-down">
                    <Trash2 size={15} />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Aktywność na żywo" icon={<Activity size={15} />} bodyClass="p-0">
          {loading && activity.length === 0 ? (
            <SkeletonRows rows={6} className="p-3" />
          ) : activity.length === 0 ? (
            <Empty title="Brak danych – śledzone portfele jeszcze nic nie kupiły" />
          ) : (
            <ul className="max-h-[70dvh] divide-y divide-line overflow-y-auto">
              {activity.slice(0, 200).map((a) => (
                <li
                  key={actKey(a)}
                  onClick={() => setSel({ chain: 'solana', address: a.mint })}
                  className="flex cursor-pointer items-center gap-3 px-3 py-2 animate-slide-in hover:bg-panel-2/70"
                >
                  <span
                    className={cx(
                      'grid size-8 shrink-0 place-items-center rounded-lg text-[10px] font-bold',
                      a.side === 'buy' ? 'bg-up-soft text-up' : 'bg-down-soft text-down',
                    )}
                  >
                    {a.side === 'buy' ? 'BUY' : 'SELL'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px]">
                      <span className="font-semibold">{a.label || shortAddr(a.wallet)}</span>
                      <span className="text-muted"> {a.side === 'buy' ? 'kupił' : 'sprzedał'} </span>
                      <span className="font-semibold">{a.symbol ?? shortAddr(a.mint)}</span>
                    </div>
                    <div className="num text-[11px] text-dim">{timeAgo(a.time, now)}</div>
                  </div>
                  <div className="num shrink-0 text-right text-[12px]">
                    <div>{fmtNum(a.solAmount, 2)} SOL</div>
                    {a.usd !== undefined && <div className="text-[11px] text-muted">{fmtUsd(a.usd)}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Modal
        open={!!remove}
        onClose={() => setRemove(null)}
        title="Usunąć portfel?"
        footer={
          <>
            <Button onClick={() => setRemove(null)}>Anuluj</Button>
            <Button variant="danger" loading={busy} onClick={doRemove}>
              Usuń
            </Button>
          </>
        }
      >
        <p>
          Przestaniesz śledzić <b>{remove?.label || shortAddr(remove?.address)}</b>.
        </p>
        <p className="num mt-1 break-all text-[12px] text-muted">{remove?.address}</p>
      </Modal>
      <TokenDrawer target={sel} onClose={() => setSel(null)} />
    </div>
  );
}
