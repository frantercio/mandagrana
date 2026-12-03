import { useEffect, useState } from 'react';
import { Delete, Fingerprint, ShieldCheck, X } from 'lucide-react';
import {
  authenticateWithBiometry,
  getAppLockConfig,
  getBiometryCapability,
  getPinLockoutRemainingSeconds,
  verifyPin,
  type BiometryCapability,
} from '../lib/appLock';

interface AuthConfirmModalProps {
  title?: string;
  subtitle?: string;
  onConfirmed: () => void;
  onCancel: () => void;
}

export function AuthConfirmModal({
  title = 'Confirme que é você',
  subtitle = 'Digite seu PIN de 4 números ou use sua biometria para concluir.',
  onConfirmed,
  onCancel,
}: AuthConfirmModalProps) {
  const cfg = getAppLockConfig();
  const [bioCap, setBioCap] = useState<BiometryCapability | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [waitSec, setWaitSec] = useState(() => getPinLockoutRemainingSeconds());

  useEffect(() => {
    void getBiometryCapability().then(setBioCap);
    if (cfg?.biometryEnabled) {
      void triggerBiometry();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (waitSec <= 0) return;
    const t = window.setInterval(() => {
      const rem = getPinLockoutRemainingSeconds();
      setWaitSec(rem);
      if (rem <= 0) setError('');
    }, 1000);
    return () => window.clearInterval(t);
  }, [waitSec]);

  async function triggerBiometry() {
    if (busy || !cfg?.biometryEnabled) return;
    setBusy(true);
    setError('');
    try {
      const ok = await authenticateWithBiometry();
      if (ok) {
        onConfirmed();
        return;
      }
      setError('Use seu PIN de 4 números abaixo.');
    } catch {
      setError('Biometria cancelada. Digite seu PIN abaixo.');
    } finally {
      setBusy(false);
    }
  }

  async function submitPin(candidate: string) {
    if (busy || waitSec > 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await verifyPin(candidate);
      if (res.ok) {
        onConfirmed();
        return;
      }
      setPin('');
      if (res.waitSeconds > 0) {
        setWaitSec(res.waitSeconds);
        setError(`Muitas tentativas. Aguarde ${res.waitSeconds}s.`);
      } else {
        setError('PIN incorreto.');
      }
    } finally {
      setBusy(false);
    }
  }

  function pressDigit(d: string) {
    if (busy || waitSec > 0 || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    setError('');
    if (next.length === 4) {
      void submitPin(next);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={20} color="#00a86b" />
            {title}
          </h2>
          <button type="button" className="close-btn" onClick={onCancel} aria-label="Cancelar">
            <X size={18} />
          </button>
        </div>

        <p className="muted" style={{ marginTop: 0, textAlign: 'center' }}>
          {subtitle}
        </p>

        <div className="pin-dots" style={{ margin: '12px 0 14px' }}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`pin-dot ${i < pin.length ? 'filled' : ''}`} />
          ))}
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>
            <span>{error}</span>
          </div>
        )}

        <div className="keypad" style={{ margin: '0 auto 14px', maxWidth: 260 }}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              className="keypad-btn"
              disabled={busy || waitSec > 0}
              onClick={() => pressDigit(d)}
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            className="keypad-btn keypad-btn-bio"
            disabled={busy || !cfg?.biometryEnabled}
            onClick={() => void triggerBiometry()}
            title={bioCap?.label || 'Biometria'}
          >
            <Fingerprint size={20} />
          </button>
          <button
            type="button"
            className="keypad-btn"
            disabled={busy || waitSec > 0}
            onClick={() => pressDigit('0')}
          >
            0
          </button>
          <button
            type="button"
            className="keypad-btn keypad-btn-ghost"
            disabled={busy || pin.length === 0}
            onClick={() => setPin((p) => p.slice(0, -1))}
            aria-label="Apagar"
          >
            <Delete size={20} />
          </button>
        </div>

        {cfg?.biometryEnabled && (
          <button
            type="button"
            className="btn btn-secondary btn-full"
            disabled={busy}
            onClick={() => void triggerBiometry()}
          >
            <Fingerprint size={18} />
            Confirmar com {bioCap?.label || 'digital ou rosto'}
          </button>
        )}
      </div>
    </div>
  );
}
