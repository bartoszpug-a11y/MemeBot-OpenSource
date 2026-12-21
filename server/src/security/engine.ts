// Security engine: aggregates RugCheck, GoPlus, Solana RPC, honeypot.is and PumpPortal early-trade data
// into a 0..100 score (100 = safest). Missing data is reported as 'unknown', never invented.
import { getDb } from '../core/db.js';
import { log } from '../core/log.js';
import type { Chain, CheckStatus, HolderInfo, SecurityCheck, SecurityReport } from '../core/types.js';
import { tokenKey } from '../core/util.js';
import { early } from '../intel/early.js';
import { registry } from '../intel/registry.js';
import * as goplus from '../sources/goplus.js';
import { isHoneypot } from '../sources/honeypot.js';
import * as rugcheck from '../sources/rugcheck.js';
import * as rpc from '../sources/solanaRpc.js';

const TTL = 10 * 60_000;
const cache = new Map<string, SecurityReport>();
const inflight = new Map<string, Promise<SecurityReport>>();

const BM_CHAIN: Record<Chain, string> = { solana: 'sol', base: 'base', ethereum: 'eth', bsc: 'bsc' };
const DEAD = new Set(['0x000000000000000000000000000000000000dead', '0x0000000000000000000000000000000000000000']);

class Builder {
  checks: SecurityCheck[] = [];
  hardFail = false;
  sources = new Set<string>();
  add(id: string, label: string, status: CheckStatus, detail: string, penalty = 0, hard = false) {
    this.checks.push({ id, label, status, detail, penalty: status === 'pass' || status === 'unknown' ? 0 : penalty });
    if (hard) this.hardFail = true;
  }
  score() {
    const s = 100 - this.checks.reduce((a, c) => a + c.penalty, 0);
    return Math.max(0, Math.min(100, Math.round(this.hardFail ? Math.min(s, 20) : s)));
  }
}

const pct = (v: number) => `${v.toFixed(1)}%`;

export function cachedSecurity(chain: Chain, address: string): SecurityReport | null {
  const k = tokenKey(chain, address);
  const c = cache.get(k);
  if (c) return c;
  const row = getDb().prepare('SELECT data FROM security WHERE key=?').get(k) as { data: string } | undefined;
  if (!row) return null;
  const r = JSON.parse(row.data) as SecurityReport;
  cache.set(k, r);
  return r;
}

export async function getSecurity(chain: Chain, address: string, opts: { force?: boolean } = {}): Promise<SecurityReport> {
  const k = tokenKey(chain, address);
  const c = cache.get(k);
  if (!opts.force && c && Date.now() - c.checkedAt < TTL) return c;
  const pending = inflight.get(k);
  if (pending) return pending;
  const p = (chain === 'solana' ? solanaReport(address) : evmReport(chain, address))
    .then((r) => {
      cache.set(k, r);
      if (cache.size > 4000) cache.delete(cache.keys().next().value!);
      getDb().prepare('INSERT INTO security(key,data,checked_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, checked_at=excluded.checked_at').run(k, JSON.stringify(r), r.checkedAt);
      return r;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

function finish(b: Builder, base: Omit<SecurityReport, 'score' | 'verdict' | 'hardFail' | 'checks' | 'sources' | 'checkedAt' | 'bubblemapsUrl'>): SecurityReport {
  const score = b.score();
  return {
    ...base,
    score,
    verdict: b.hardFail ? 'danger' : score >= 75 ? 'safe' : score >= 55 ? 'caution' : 'danger',
    hardFail: b.hardFail,
    checks: b.checks,
    sources: [...b.sources],
    bubblemapsUrl: `https://app.bubblemaps.io/${BM_CHAIN[base.chain]}/token/${base.address}`,
    checkedAt: Date.now(),
  };
}

function concentrationChecks(b: Builder, holders: HolderInfo[] | null): number | null {
  if (!holders || !holders.length) {
    b.add('top10', 'Koncentracja top 10 holderów', 'unknown', 'Brak danych o holderach');
    return null;
  }
  const top10 = holders.slice(0, 10).reduce((a, h) => a + h.pct, 0);
  const max = holders[0]?.pct ?? 0;
  if (top10 > 50) b.add('top10', 'Koncentracja top 10 holderów', 'fail', `Top 10 (bez puli/LP) trzyma ${pct(top10)} podaży`, 25);
  else if (top10 > 35) b.add('top10', 'Koncentracja top 10 holderów', 'warn', `Top 10 trzyma ${pct(top10)} podaży`, 15);
  else if (top10 > 25) b.add('top10', 'Koncentracja top 10 holderów', 'warn', `Top 10 trzyma ${pct(top10)} podaży`, 7);
  else b.add('top10', 'Koncentracja top 10 holderów', 'pass', `Top 10 trzyma ${pct(top10)} podaży`);
  if (max > 15) b.add('whale', 'Największy holder', 'fail', `Jeden portfel ma ${pct(max)}`, 10);
  else if (max > 8) b.add('whale', 'Największy holder', 'warn', `Jeden portfel ma ${pct(max)}`, 5);
  else b.add('whale', 'Największy holder', 'pass', `Maks. ${pct(max)} na portfel`);
  return top10;
}

// ---------------------------------------------------------------- Solana
async function solanaReport(mint: string): Promise<SecurityReport> {
  const b = new Builder();
  const tok = registry.get('solana', mint);
  const [rcR, gpR] = await Promise.allSettled([rugcheck.report(mint), goplus.solanaSecurity(mint)]);
  const rc = rcR.status === 'fulfilled' ? rcR.value : null;
  const gp = gpR.status === 'fulfilled' ? gpR.value : null;
  if (rc) b.sources.add('rugcheck');
  if (gp) b.sources.add('goplus');

  let mintAuthority: string | null | undefined;
  let freezeAuthority: string | null | undefined;
  let holders: HolderInfo[] | null = null;
  let supplyRaw: number | undefined;

  if (rc) {
    mintAuthority = rc.token?.mintAuthority ?? rc.mintAuthority ?? null;
    freezeAuthority = rc.token?.freezeAuthority ?? rc.freezeAuthority ?? null;
    supplyRaw = rc.token?.supply;
    const known = rc.knownAccounts ?? {};
    const excluded = new Set<string>();
    for (const [addr, info] of Object.entries(known)) if (['AMM', 'LOCKER'].includes(info.type)) excluded.add(addr);
    for (const m of (rc.markets ?? []) as any[]) for (const k of ['pubkey', 'liquidityAAccount', 'liquidityBAccount', 'mintAAccount', 'mintBAccount']) if (m[k]) excluded.add(m[k]);
    holders = (rc.topHolders ?? [])
      .filter((h) => !excluded.has(h.address) && !(h.owner && excluded.has(h.owner)))
      .map((h) => ({ address: h.address, owner: h.owner, pct: h.pct, insider: h.insider, label: h.owner && known[h.owner]?.name }))
      .sort((a, b2) => b2.pct - a.pct);
  } else {
    // Fallback: on-chain RPC
    try {
      const mi = await rpc.getMintInfo(mint);
      if (mi) {
        b.sources.add('solana-rpc');
        mintAuthority = mi.mintAuthority;
        freezeAuthority = mi.freezeAuthority;
        const largest = await rpc.getLargestAccounts(mint);
        // Can't reliably tell pool accounts apart without RugCheck → drop the single largest account if it's > 20% (usually the pool / bonding curve).
        let list = largest.map((l) => ({ address: l.address, pct: mi.supply ? (l.uiAmount / mi.supply) * 100 : 0 }));
        if (list[0]?.pct > 20) list = list.slice(1);
        holders = list;
      }
    } catch (e) {
      log.debug({ err: (e as Error).message }, 'rpc fallback failed');
    }
  }

  // Authorities
  if (mintAuthority === undefined) b.add('mint', 'Mint authority', 'unknown', 'Nie udało się odczytać');
  else if (mintAuthority) b.add('mint', 'Mint authority', 'fail', `Aktywna (${mintAuthority.slice(0, 6)}…) – można dodrukować tokeny`, 40, true);
  else b.add('mint', 'Mint authority', 'pass', 'Wyłączona (revoked)');
  if (freezeAuthority === undefined) b.add('freeze', 'Freeze authority', 'unknown', 'Nie udało się odczytać');
  else if (freezeAuthority) b.add('freeze', 'Freeze authority', 'fail', 'Aktywna – dev może zamrozić Twoje tokeny', 40, true);
  else b.add('freeze', 'Freeze authority', 'pass', 'Wyłączona (revoked)');

  if (rc?.rugged) b.add('rugged', 'Rug pull', 'fail', 'RugCheck oznaczył token jako RUGGED', 100, true);

  const top10 = concentrationChecks(b, holders);

  // Insider networks (wallet links) – RugCheck graph analysis (Bubblemaps API requires partner key)
  let insiderNetworks: SecurityReport['insiderNetworks'] = [];
  if (rc) {
    insiderNetworks = (rc.insiderNetworks ?? []).map((n) => ({ id: n.id, size: n.size, type: n.type, pctSupply: supplyRaw ? (n.tokenAmount / supplyRaw) * 100 : 0 }));
    const insPct = insiderNetworks.reduce((a, n) => a + n.pctSupply, 0);
    const wallets = rc.graphInsidersDetected ?? 0;
    const detail = `${wallets} powiązanych portfeli w ${insiderNetworks.length} sieciach, ${pct(insPct)} podaży (graf transferów RugCheck; wizualizacja: Bubblemaps)`;
    if (insPct > 20) b.add('insiders', 'Powiązane portfele / insiderzy', 'fail', detail, 20);
    else if (insPct > 8) b.add('insiders', 'Powiązane portfele / insiderzy', 'warn', detail, 10);
    else if (wallets > 0) b.add('insiders', 'Powiązane portfele / insiderzy', 'warn', detail, 4);
    else b.add('insiders', 'Powiązane portfele / insiderzy', 'pass', 'Nie wykryto sieci powiązanych portfeli');
  } else b.add('insiders', 'Powiązane portfele / insiderzy', 'unknown', 'Brak raportu RugCheck');

  // Dev wallet + launch (snipers/bundles): live PumpPortal stats, else reconstructed from Solana RPC
  const ea = early.get(mint) ?? (tok && Date.now() - (tok.pairCreatedAt ?? tok.firstSeen) < 12 * 3600_000 ? await early.analyzeLaunch(mint) : null);
  const eaLive = early.isLive(mint);
  const dev: SecurityReport['dev'] = { address: rc?.creator ?? ea?.creator ?? tok?.creator };
  if (rc && supplyRaw && rc.creatorBalance !== undefined) dev.balancePct = (rc.creatorBalance / supplyRaw) * 100;
  if (rc?.creatorTokens) dev.otherTokens = rc.creatorTokens.length;
  if (ea) {
    if (eaLive) dev.sold = ea.devSold;
    else if (dev.balancePct !== undefined && ea.devInitialBuyPct > 0.5) dev.sold = dev.balancePct < ea.devInitialBuyPct * 0.2;
    dev.initialBuyPct = ea.devInitialBuyPct;
  }
  if (dev.balancePct !== undefined) {
    if (dev.balancePct > 10) b.add('devbal', 'Saldo dewelopera', 'fail', `Dev trzyma ${pct(dev.balancePct)}`, 10);
    else if (dev.balancePct > 5) b.add('devbal', 'Saldo dewelopera', 'warn', `Dev trzyma ${pct(dev.balancePct)}`, 5);
    else b.add('devbal', 'Saldo dewelopera', 'pass', `Dev trzyma ${pct(dev.balancePct)}`);
  } else b.add('devbal', 'Saldo dewelopera', 'unknown', 'Brak danych');
  if (dev.otherTokens !== undefined) {
    if (dev.otherTokens > 5) b.add('devserial', 'Historia dewelopera', 'fail', `Seryjny launcher: ${dev.otherTokens} innych tokenów`, 12);
    else if (dev.otherTokens > 1) b.add('devserial', 'Historia dewelopera', 'warn', `${dev.otherTokens} inne tokeny tego dewelopera`, 5);
    else b.add('devserial', 'Historia dewelopera', 'pass', dev.otherTokens ? '1 inny token' : 'Brak innych tokenów');
  }
  if (dev.sold) b.add('devsold', 'Dev sprzedał', 'warn', eaLive ? 'Deweloper sprzedawał w pierwszych minutach' : `Dev kupił ${pct(ea!.devInitialBuyPct)} na starcie, dziś ma ${pct(dev.balancePct ?? 0)}`, 10);

  // Snipers & bundles (PumpPortal live data – only for launches seen live)
  let snipers: SecurityReport['snipers'] = null;
  let bundle: SecurityReport['bundle'] = null;
  if (ea) {
    snipers = ea.snipers;
    bundle = ea.bundle;
    const win = eaLive ? 'w 3 s' : 'w pierwszych 3 slotach';
    if (snipers.pctSupply > 15) b.add('snipers', 'Snajperzy', 'fail', `${snipers.count} snajperów kupiło ${pct(snipers.pctSupply)} ${win}`, 15);
    else if (snipers.pctSupply > 5) b.add('snipers', 'Snajperzy', 'warn', `${snipers.count} snajperów, ${pct(snipers.pctSupply)} podaży`, 7);
    else b.add('snipers', 'Snajperzy', 'pass', `${snipers.count} snajperów, ${pct(snipers.pctSupply)} podaży`);
    const bw = eaLive ? 'w 1. sekundzie' : 'w slocie utworzenia';
    if (bundle.wallets >= 4 || bundle.pctSupply > 15) b.add('bundle', 'Bundlery', 'fail', `${bundle.wallets} portfeli ${bw}, ${pct(bundle.pctSupply)} podaży`, 12);
    else if (bundle.wallets >= 3) b.add('bundle', 'Bundlery', 'warn', `${bundle.wallets} portfele ${bw}`, 5);
    else b.add('bundle', 'Bundlery', 'pass', `${bundle.wallets} portf. ${bw}`);
    if (ea.devInitialBuyPct > 10) b.add('devbuy', 'Zakup dewelopera na starcie', 'warn', `Dev kupił ${pct(ea.devInitialBuyPct)} przy tworzeniu`, 8);
    b.sources.add(eaLive ? 'pumpportal' : 'solana-rpc');
  } else {
    b.add('snipers', 'Snajperzy / bundlery', 'unknown', 'Brak danych startu (tylko tokeny pump.fun < 12 h z krótką historią)');
  }

  // Liquidity
  const liqUsd = tok?.liquidityUsd ?? rc?.totalMarketLiquidity;
  let lpLockedPct: number | undefined;
  for (const m of rc?.markets ?? []) if (m.lp?.lpLockedPct !== undefined) lpLockedPct = Math.max(lpLockedPct ?? 0, m.lp.lpLockedPct);
  if (tok?.onBondingCurve) b.add('liq', 'Płynność', 'pass', 'Bonding curve pump.fun – płynność zapewnia kontrakt');
  else if (liqUsd === undefined) b.add('liq', 'Płynność', 'unknown', 'Brak danych o płynności');
  else if (liqUsd < 5000) b.add('liq', 'Płynność', 'fail', `Tylko $${Math.round(liqUsd)}`, 15);
  else if (liqUsd < 15000) b.add('liq', 'Płynność', 'warn', `$${Math.round(liqUsd)}`, 7);
  else b.add('liq', 'Płynność', 'pass', `$${Math.round(liqUsd)}`);
  if (!tok?.onBondingCurve && lpLockedPct !== undefined) {
    if (lpLockedPct < 50) b.add('lplock', 'LP zablokowane/spalone', 'fail', `Tylko ${pct(lpLockedPct)} LP zablokowane`, 15);
    else if (lpLockedPct < 90) b.add('lplock', 'LP zablokowane/spalone', 'warn', `${pct(lpLockedPct)} LP zablokowane`, 5);
    else b.add('lplock', 'LP zablokowane/spalone', 'pass', `${pct(lpLockedPct)} LP zablokowane`);
  }

  // Transfer fee (Token-2022)
  const feePct = rc?.transferFee?.pct ?? 0;
  if (feePct > 10) b.add('tax', 'Podatek transferowy', 'fail', `Transfer fee ${feePct}%`, 30, true);
  else if (feePct > 0) b.add('tax', 'Podatek transferowy', 'warn', `Transfer fee ${feePct}%`, 10);

  // GoPlus extra token-2022 / authority checks
  if (gp) {
    const on = (x: any) => x?.status === '1';
    if (on(gp.balance_mutable_authority)) b.add('gp_balance', 'Modyfikowalne salda', 'fail', 'Authority może zmieniać salda (GoPlus)', 40, true);
    if (gp.non_transferable === '1') b.add('gp_nontransfer', 'Token nietransferowalny', 'fail', 'Nie da się sprzedać (GoPlus)', 50, true);
    if (Array.isArray(gp.transfer_hook) && gp.transfer_hook.length) b.add('gp_hook', 'Transfer hook', 'fail', 'Kontrakt ma transfer hook – możliwa blokada sprzedaży', 15);
    if (on(gp.closable)) b.add('gp_close', 'Zamykalne konta', 'warn', 'Authority może zamknąć konto tokena', 10);
    if (on(gp.metadata_mutable)) b.add('gp_meta', 'Zmienne metadane', 'warn', 'Metadane mogą być zmienione', 3);
  }

  // Other RugCheck risks not covered above
  if (rc?.risks?.length) {
    const covered = /mint|freeze|liquidity|holder|creator|insider|lp |rugged|transfer fee/i;
    const extra = rc.risks.filter((r) => !covered.test(r.name));
    const danger = extra.filter((r) => r.level === 'danger');
    const warn = extra.filter((r) => r.level === 'warn');
    if (danger.length || warn.length)
      b.add('rc_other', 'Inne ryzyka (RugCheck)', danger.length ? 'fail' : 'warn', extra.map((r) => r.name).join(', '), Math.min(24, danger.length * 8) + Math.min(6, warn.length * 2));
  }

  if (!rc && !gp && mintAuthority === undefined) b.add('nodata', 'Dostępność danych', 'fail', 'Żadne źródło bezpieczeństwa nie odpowiedziało', 50, true);

  return finish(b, {
    chain: 'solana',
    address: mint,
    topHolders: (holders ?? []).slice(0, 10),
    top10Pct: top10,
    insiderNetworks,
    snipers,
    bundle,
    dev,
    liquidity: { usd: liqUsd, lpLockedPct },
    mintAuthority,
    freezeAuthority,
    sellTax: feePct || undefined,
    buyTax: feePct || undefined,
    rugcheckScore: rc?.score_normalised,
  });
}

// ---------------------------------------------------------------- EVM
async function evmReport(chain: Exclude<Chain, 'solana'>, address: string): Promise<SecurityReport> {
  const b = new Builder();
  const tok = registry.get(chain, address);
  let gp: goplus.GpEvm | null = null;
  try {
    gp = await goplus.evmSecurity(chain, address);
    if (gp && Object.keys(gp).length) b.sources.add('goplus');
    else gp = null;
  } catch {
    gp = null;
  }
  const f = (x?: string) => (x === undefined || x === '' ? undefined : Number(x));
  let honeypot: boolean | undefined;
  let buyTax: number | undefined;
  let sellTax: number | undefined;

  if (gp) {
    honeypot = gp.is_honeypot === '1';
    buyTax = f(gp.buy_tax) !== undefined ? f(gp.buy_tax)! * 100 : undefined;
    sellTax = f(gp.sell_tax) !== undefined ? f(gp.sell_tax)! * 100 : undefined;
  }
  if (honeypot === undefined || sellTax === undefined) {
    try {
      const hp = await isHoneypot(address, goplus.EVM_CHAIN_ID[chain]);
      b.sources.add('honeypot.is');
      if (hp.honeypotResult) honeypot = honeypot || hp.honeypotResult.isHoneypot;
      if (hp.simulationResult) {
        buyTax ??= hp.simulationResult.buyTax;
        sellTax ??= hp.simulationResult.sellTax;
      }
    } catch {
      /* 404 is common for brand-new pairs */
    }
  }

  if (honeypot === undefined) b.add('honeypot', 'Honeypot', 'unknown', 'Brak symulacji sprzedaży');
  else if (honeypot) b.add('honeypot', 'Honeypot', 'fail', 'Nie da się sprzedać (honeypot)', 100, true);
  else b.add('honeypot', 'Honeypot', 'pass', 'Symulacja sprzedaży OK');

  if (sellTax === undefined) b.add('selltax', 'Podatek sprzedaży', 'unknown', 'Brak danych');
  else if (sellTax > 15) b.add('selltax', 'Podatek sprzedaży', 'fail', `${sellTax.toFixed(1)}%`, 40, true);
  else if (sellTax > 5) b.add('selltax', 'Podatek sprzedaży', 'warn', `${sellTax.toFixed(1)}%`, 15);
  else b.add('selltax', 'Podatek sprzedaży', 'pass', `${sellTax.toFixed(1)}%`);
  if (buyTax !== undefined) {
    if (buyTax > 10) b.add('buytax', 'Podatek kupna', 'fail', `${buyTax.toFixed(1)}%`, 10);
    else b.add('buytax', 'Podatek kupna', 'pass', `${buyTax.toFixed(1)}%`);
  }

  let holders: HolderInfo[] | null = null;
  let lpLockedPct: number | undefined;
  let ownerActive: boolean | undefined;
  const dev: SecurityReport['dev'] = {};
  if (gp) {
    const owner = (gp.owner_address ?? '').toLowerCase();
    ownerActive = !!owner && !DEAD.has(owner);
    if (gp.cannot_sell_all === '1') b.add('sellall', 'Sprzedaż całości', 'fail', 'Nie można sprzedać wszystkich tokenów', 40, true);
    if (gp.is_mintable === '1') {
      if (ownerActive) b.add('mint', 'Mint (dodruk)', 'fail', 'Owner może dodrukować tokeny', 40, true);
      else b.add('mint', 'Mint (dodruk)', 'warn', 'Funkcja mint istnieje, owner zrzekł się praw', 5);
    } else b.add('mint', 'Mint (dodruk)', 'pass', 'Brak funkcji mint');
    if (gp.is_open_source === '0') b.add('src', 'Kod źródłowy', 'fail', 'Kontrakt niezweryfikowany', 20);
    else if (gp.is_open_source === '1') b.add('src', 'Kod źródłowy', 'pass', 'Zweryfikowany');
    if (gp.hidden_owner === '1') b.add('hidden', 'Ukryty owner', 'fail', 'Ukryty właściciel', 15);
    if (gp.transfer_pausable === '1') b.add('pause', 'Wstrzymywanie transferów', 'fail', 'Owner może zatrzymać transfery', 15, ownerActive);
    if (gp.is_blacklisted === '1') b.add('blacklist', 'Blacklista', 'warn', 'Kontrakt ma blacklistę', 10);
    if (gp.is_proxy === '1') b.add('proxy', 'Proxy (upgradeable)', 'warn', 'Kontrakt można podmienić', 10);
    b.add('owner', 'Własność kontraktu', ownerActive ? 'warn' : 'pass', ownerActive ? `Owner aktywny ${owner.slice(0, 8)}…` : 'Renounced', 5);
    dev.address = gp.creator_address;
    const cp = f(gp.creator_percent);
    if (cp !== undefined) {
      dev.balancePct = cp * 100;
      if (dev.balancePct > 10) b.add('devbal', 'Saldo dewelopera', 'fail', `Dev trzyma ${pct(dev.balancePct)}`, 10);
      else b.add('devbal', 'Saldo dewelopera', 'pass', `Dev trzyma ${pct(dev.balancePct)}`);
    }
    const lpAddrs = new Set((gp.lp_holders ?? []).map((l) => l.address.toLowerCase()));
    holders = (gp.holders ?? [])
      .filter((h) => !DEAD.has(h.address.toLowerCase()) && !lpAddrs.has(h.address.toLowerCase()) && !(h.is_contract && h.tag))
      .map((h) => ({ address: h.address, pct: Number(h.percent) * 100, label: h.tag || undefined }))
      .sort((a, c) => c.pct - a.pct);
    if (gp.lp_holders?.length) lpLockedPct = gp.lp_holders.filter((l) => l.is_locked === 1 || DEAD.has(l.address.toLowerCase())).reduce((a, l) => a + Number(l.percent) * 100, 0);
  } else {
    b.add('goplus', 'Analiza kontraktu', 'unknown', 'GoPlus nie zwrócił danych (zbyt nowy token?)');
  }
  const top10 = concentrationChecks(b, holders);

  const liqUsd = tok?.liquidityUsd;
  if (liqUsd === undefined) b.add('liq', 'Płynność', 'unknown', 'Brak danych');
  else if (liqUsd < 5000) b.add('liq', 'Płynność', 'fail', `Tylko $${Math.round(liqUsd)}`, 15);
  else if (liqUsd < 15000) b.add('liq', 'Płynność', 'warn', `$${Math.round(liqUsd)}`, 7);
  else b.add('liq', 'Płynność', 'pass', `$${Math.round(liqUsd)}`);
  if (lpLockedPct !== undefined) {
    if (lpLockedPct < 50) b.add('lplock', 'LP zablokowane/spalone', 'fail', `${pct(lpLockedPct)}`, 15);
    else b.add('lplock', 'LP zablokowane/spalone', 'pass', `${pct(lpLockedPct)}`);
  }
  b.add('insiders', 'Powiązane portfele', 'unknown', 'Analiza grafu portfeli dostępna dla Solany (RugCheck); dla EVM użyj linku Bubblemaps');
  if (!gp && honeypot === undefined) b.add('nodata', 'Dostępność danych', 'fail', 'Brak danych bezpieczeństwa', 50, true);

  return finish(b, {
    chain,
    address,
    topHolders: (holders ?? []).slice(0, 10),
    top10Pct: top10,
    insiderNetworks: [],
    snipers: null,
    bundle: null,
    dev,
    liquidity: { usd: liqUsd, lpLockedPct },
    mintAuthority: gp ? (gp.is_mintable === '1' && ownerActive ? gp.owner_address ?? 'owner' : null) : undefined,
    freezeAuthority: gp ? (gp.transfer_pausable === '1' && ownerActive ? gp.owner_address ?? 'owner' : null) : undefined,
    honeypot,
    buyTax,
    sellTax,
  });
}
