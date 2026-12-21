import { useState, type FormEvent } from 'react';
import { ScanSearch, ShieldCheck } from 'lucide-react';
import { CHAINS, type Chain } from '../types';
import { api, errMsg, type ScanResult } from '../lib/api';
import { CHAIN_LABEL } from '../lib/format';
import { Button, Card, cx, Empty, ErrorNote, Field, inputCls, PageHeader, Skeleton } from '../components/ui';
import { DetailBody } from '../components/token/TokenDetail';

const looksEvm = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a);
const looksSol = (a: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);

export default function Security() {
  const [address, setAddress] = useState('');
  const [chain, setChain] = useState<Chain>('solana');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);

  const onAddress = (v: string) => {
    setAddress(v);
    const a = v.trim();
    if (looksEvm(a) && chain === 'solana') setChain('base');
    else if (looksSol(a) && chain !== 'solana') setChain('solana');
  };

  const valid = chain === 'solana' ? looksSol(address.trim()) : looksEvm(address.trim());

  const scan = async (e: FormEvent) => {
    e.preventDefault();
    const a = address.trim();
    if (!a) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.scan(chain, a));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Skaner bezpieczeństwa" subtitle="Sprawdź dowolny token: honeypot, mint/freeze, holderzy, insiderzy, snajperzy, bundle, dev" />
      <Card className="mb-3 sm:mb-4">
        <form onSubmit={scan} className="grid gap-3 sm:grid-cols-[150px_minmax(0,1fr)_auto] sm:items-end">
          <Field label="Sieć">
            <select className={inputCls} value={chain} onChange={(e) => setChain(e.target.value as Chain)}>
              {CHAINS.map((c) => (
                <option key={c} value={c}>
                  {CHAIN_LABEL[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Adres kontraktu / mint">
            <input
              className={cx(inputCls, 'num', address && !valid && 'border-warn/60')}
              placeholder={chain === 'solana' ? 'np. mint SPL (base58)' : '0x…'}
              value={address}
              onChange={(e) => onAddress(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Button type="submit" variant="primary" loading={busy} disabled={!address.trim()} className="sm:mb-0">
            <ScanSearch size={15} /> Skanuj
          </Button>
        </form>
        {address && !valid && <p className="mt-2 text-[11px] text-warn">Adres nie wygląda na poprawny dla sieci {CHAIN_LABEL[chain]}.</p>}
      </Card>

      <ErrorNote error={error} />

      {busy && (
        <Card bodyClass="space-y-3 p-4">
          <div className="flex items-center gap-4">
            <Skeleton className="h-20 w-32" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-full" />
            </div>
          </div>
          <Skeleton className="h-48 w-full" />
          <p className="text-center text-[12px] text-muted">Skanowanie… zapytania do kilku źródeł mogą potrwać do ~20 s.</p>
        </Card>
      )}

      {result && !busy && (
        <Card bodyClass="p-0" className="overflow-hidden">
          {result.token || result.security || result.analysis ? (
            <DetailBody detail={{ ...result, early: null }} />
          ) : (
            <Empty title="Brak danych dla tego adresu" hint="Token może nie mieć jeszcze pary DEX ani danych w źródłach." />
          )}
        </Card>
      )}

      {!result && !busy && !error && (
        <Card>
          <Empty icon={<ShieldCheck size={18} />} title="Wklej adres tokena, aby uruchomić pełny raport" hint="Wynik 0–100 (100 = najbezpieczniej) + werdykt i lista kontroli." />
        </Card>
      )}
    </div>
  );
}
