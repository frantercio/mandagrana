import { useCallback, useEffect, useState } from 'react';
import { Delete, Fingerprint, Lock, ScanFace } from 'lucide-react';
import {
  authenticateWithBiometry,
  getAppLockConfig,
  getPinLockoutRemainingSeconds,
  verifyPin,
} from '../lib/appLock';
import { clearAllLocalData } from '../lib/storage';
import type { UserProfile } from '../types';
import { Avatar } from './Avatar';

interface LockScreenProps {
  profile: UserProfile;
  onUnlock: () => void;
  onForgotReset: () => void;
}

export function LockScreen({ profile, onUnlock, onForgotReset }: LockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [waitSeconds, setWaitSeconds] = useState(() => getPinLockoutRemainingSeconds());
  const [checking, setChecking] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  const lockCfg = getAppLockConfig();
  const biometryEnabled = Boolean(lockCfg?.biometryEnabled);

  const triggerBiometry = useCallback(async () => {
    if (!biometryEnabled) return;
    setError('');
    try {
      const ok = await authenticateWithBiometry();
      if (ok) onUnlock();
    } catch {
      // User cancelled or chose "Usar PIN"
    }
  }, [biometryEnabled, onUnlock]);

  useEffect(() => {
    if (!biometryEnabled) return;
    const t = window.setTimeout(() => {
      void triggerBiometry();
    }, 280);
    return () => window.clearTimeout(t);
  }, [biometryEnabled, triggerBiometry]);

  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setWaitSeconds(getPinLockoutRemainingSeconds());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waitSeconds]);

  async function handleDigit(digit: string) {
    if (checking || waitSeconds > 0 || pin.length >= 4) return;
    const next = pin + digit;
    setPin(next);
    setError('');

    if (next.length === 4) {
      setChecking(true);
      try {
        const res = await verifyPin(next);
        if (res.ok) {
          onUnlock();
          return;
        }
        setPin('');
        if (res.waitSeconds > 0) {
          setWaitSeconds(res.waitSeconds);
          setError(`Muitas tentativas. Aguarde ${res.waitSeconds}s para tentar novamente.`);
        } else {
          setError('PIN incorreto. Tente novamente.');
        }
      } finally {
        setChecking(false);
      }
    }
  }

  function handleBackspace() {
    if (checking) return;
    setPin((prev) => prev.slice(0, -1));
    setError('');
  }

  return (
    <div className="lock-screen">
      <div style={{ width: '100%', maxWidth: 360, textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          <Avatar name={profile.name} picture={profile.picture} size={64} />
        </div>
        <h2 style={{ margin: '0 0 4px', fontSize: '1.25rem', fontWeight: 800 }}>
          Olá, {profile.name}
        </h2>
        <p className="muted" style={{ margin: '0 0 18px' }}>
          {biometryEnabled
            ? 'Entre com sua digital, rosto ou PIN de 4 números'
            : 'Digite seu PIN de 4 números para entrar'}
        </p>

        <div className="pin-dots" aria-label="PIN digitado">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`pin-dot ${i < pin.length ? 'filled' : ''}`} />
          ))}
        </div>

        <div style={{ minHeight: 24, marginBottom: 14 }}>
          {waitSeconds > 0 ? (
            <span style={{ color: 'var(--danger)', fontSize: '0.84rem', fontWeight: 600 }}>
              Bloqueio temporário: aguarde {waitSeconds}s
            </span>
          ) : error ? (
            <span style={{ color: 'var(--danger)', fontSize: '0.84rem', fontWeight: 600 }}>
              {error}
            </span>
          ) : null}
        </div>

        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              className="keypad-btn"
              onClick={() => void handleDigit(d)}
              disabled={checking || waitSeconds > 0}
            >
              {d}
            </button>
          ))}

          {biometryEnabled ? (
            <button
              type="button"
              className="keypad-btn keypad-btn-bio"
              onClick={() => void triggerBiometry()}
              title="Entrar com dedo ou rosto"
              aria-label="Entrar com dedo ou rosto"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Fingerprint size={20} />
                <ScanFace size={18} />
              </span>
            </button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9ca3af' }}>
              <Lock size={18} />
            </div>
          )}

          <button
            type="button"
            className="keypad-btn"
            onClick={() => void handleDigit('0')}
            disabled={checking || waitSeconds > 0}
          >
            0
          </button>

          <button
            type="button"
            className="keypad-btn keypad-btn-ghost"
            onClick={handleBackspace}
            aria-label="Apagar"
          >
            <Delete size={22} />
          </button>
        </div>

        {biometryEnabled && (
          <button
            type="button"
            className="btn btn-secondary btn-full"
            style={{ marginTop: 14 }}
            onClick={() => void triggerBiometry()}
          >
            <Fingerprint size={18} />
            Usar dedo ou rosto
          </button>
        )}

        <div style={{ marginTop: 18 }}>
          {!showForgot ? (
            <button
              type="button"
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--text-muted)',
                fontSize: '0.83rem',
                fontWeight: 600,
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
              onClick={() => setShowForgot(true)}
            >
              Esqueci meu PIN
            </button>
          ) : (
            <div className="alert alert-warning" style={{ textAlign: 'left', flexDirection: 'column' }}>
              <span>
                Por segurança, o PIN não pode ser recuperado sem apagar este aparelho. Se você tem seu{' '}
                <strong>Código Secreto</strong> ou sua <strong>Cópia Protegida</strong>, pode sair e restaurar sua conta.
              </span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, width: '100%' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowForgot(false)}
                >
                  Voltar
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    clearAllLocalData();
                    onForgotReset();
                  }}
                >
                  Sair e restaurar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
