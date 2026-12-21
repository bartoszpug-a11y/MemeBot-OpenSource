import { engine } from '../trading/engine.js';
import { getSettings } from '../trading/settings.js';
import { armSessionOnStart, startNewTest } from '../trading/testSession.js';
import { config } from '../core/config.js';

const fmt = (v: number) => `${v >= 0 ? '+' : ''}$${v.toFixed(2)}`;

export async function handleCommand(cmd: string, args: string[]): Promise<string> {
  const strat = getSettings().primaryStrategy;
  switch (cmd) {
    case '/start':
    case '/help':
      return [
        '🤖 MEMECOIN BOT (paper trading)',
        '/status – stan bota',
        '/pnl – wynik portfela',
        '/positions – otwarte pozycje',
        '/pause – wstrzymaj nowe wejścia',
        '/resume – wznów handel',
        '/stop – AWARYJNY STOP (zamyka wszystkie pozycje)',
        '/reset POTWIERDZAM – reset portfela wirtualnego',
      ].join('\n');
    case '/status': {
      const s = engine.summary(strat);
      const state = engine.killSwitch ? '🛑 AWARYJNY STOP' : engine.running ? '🟢 działa' : '⏸ wstrzymany';
      return `Stan: ${state}\nStrategia: ${strat}\nAuto-trade: ${getSettings().autoTrade ? 'tak' : 'nie'}\nKapitał: $${s.equity.toFixed(2)} (gotówka $${s.cash.toFixed(2)})\nOtwarte pozycje: ${s.openPositions}`;
    }
    case '/pnl': {
      const s = engine.summary(strat);
      return [
        `Equity: $${s.equity.toFixed(2)}`,
        `PnL całkowity: ${fmt(s.totalPnl)} (${s.totalPnlPct.toFixed(2)}%)`,
        `Zrealizowany: ${fmt(s.realizedPnl)}`,
        `Niezrealizowany: ${fmt(s.unrealizedPnl)}`,
        `Dziś: ${fmt(s.todayPnl)}`,
        `Win rate: ${(s.winRate * 100).toFixed(1)}% (${s.wins}W/${s.losses}L)`,
        `Opłaty: $${s.totalFees.toFixed(2)}`,
        `Max drawdown: ${s.maxDrawdownPct.toFixed(1)}%`,
      ].join('\n');
    }
    case '/positions': {
      const ps = engine.listPositions('open', strat);
      if (!ps.length) return 'Brak otwartych pozycji.';
      return ps
        .map((p) => `${p.symbol} (${p.chain}) $${p.sizeUsd} → PnL ${fmt(p.realizedPnlUsd + p.unrealizedPnlUsd)} (${p.pnlPct.toFixed(1)}%), SL ${(((p.stopLossPrice - p.entryPrice) / p.entryPrice) * 100).toFixed(0)}%`)
        .join('\n');
    }
    case '/pause':
      engine.pause();
      return '⏸ Wstrzymano nowe wejścia. Otwarte pozycje są dalej zarządzane.';
    case '/resume':
      armSessionOnStart();
      engine.resume();
      return '🟢 Handel (paper) wznowiony.';
    case '/stop': {
      const n = await engine.emergencyStop();
      return `🛑 AWARYJNY STOP wykonany. Zamknięto ${n} pozycji. Wznowienie: /resume`;
    }
    case '/reset':
      if (args[0] !== 'POTWIERDZAM') return 'Aby zresetować portfel wpisz: /reset POTWIERDZAM';
      await startNewTest({ capital: Number(args[1]) >= 10 ? Number(args[1]) : config.startingCapital, reason: 'Nowy test z Telegrama' });
      return '♻️ Nowy test paper tradingu rozpoczęty, poprzednie wyniki zarchiwizowane.';
    default:
      return 'Nieznana komenda. /help';
  }
}
