import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { api, ApiError, errMsg, setToken } from '../lib/api';
import { useStore } from '../lib/store';
import { Button, inputCls } from '../components/ui';
import { PaperBadge } from '../components/Layout';

export default function Login({ onDone, hadToken }: { onDone: () => void; hadToken: boolean }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(hadToken ? 'Sesja wygasła – zaloguj się ponownie.' : null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const { token } = await api.login(password);
      setToken(token);
      useStore.getState().setAuth('checking');
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Nieprawidłowe hasło' : errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scroll-root grid place-items-center px-4 pt-safe pb-safe">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-line-2 bg-panel/90 p-6 shadow-2xl animate-slide-up">
        <div className="mb-6 flex items-center gap-3">
          <img src="/icon.svg" alt="" className="size-10" />
          <div>
            <h1 className="text-[17px] font-bold">MemeBot</h1>
            <p className="text-[12px] text-muted">Panel bota – wymagane logowanie</p>
          </div>
          <span className="ml-auto">
            <PaperBadge />
          </span>
        </div>
        <label className="mb-1.5 block text-[12px] font-medium text-muted" htmlFor="pw">
          Hasło panelu
        </label>
        <div className="relative">
          <Lock size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
          <input
            id="pw"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`${inputCls} pl-9`}
            placeholder="••••••••"
          />
        </div>
        {error && <p className="mt-2 text-[12px] text-down">{error}</p>}
        <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={!password}>
          Zaloguj
        </Button>
        <p className="mt-4 text-center text-[11px] text-dim">Hasło ustawiasz zmienną DASHBOARD_PASSWORD na serwerze.</p>
      </form>
    </div>
  );
}
