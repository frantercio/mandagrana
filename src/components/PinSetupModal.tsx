import { useEffect, useState } from 'react';
import { CheckCircle2, Fingerprint, ScanFace, ShieldCheck, X } from 'lucide-react';
import {
  getBiometryCapability,
  savePinAndBiometryLock,
  type BiometryCapability,
} from '../lib/appLock';

interface PinSetupModalProps {
  userName: string;
  isFirstTimeSetup?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function PinSetupModal({
  userName,
  isFirstTimeSetup = false,
  onClose,
  onSaved,
}: PinSetupModalProps) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [useBiometry, setUseBiometry] = useState(true);
  const [capability, setCapability] = useState<BiometryCapability | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void getBiometryCapability().then((cap) => {
      setCapability(cap);
      setUseBiometry(cap.supported);
    });
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{4}$/.test(pin)) {
      setError('Digite um PIN com exatamente 4 números.');
      return;
    }
    if (pin !== confirmPin) {
      setError('Os dois PINs digitados não são iguais.');
      return;
    }

    setError('');
    setSaving(true);
    try {
      await savePinAndBiometryLock(pin, Boolean(capability?.supported && useBiometry), userName);
      onSaved();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ativar a biometria agora. Tente novamente.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{isFirstTimeSetup ? 'Proteja sua entrada' : 'Configurar PIN e Biometria'}</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="alert alert-success" style={{ marginBottom: 14 }}>
            <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              Crie um PIN de 4 números para ninguém abrir seu dinheiro se pegar seu celular desbloqueado.
            </span>
          </div>

          <div className="field">
            <label htmlFor="pin-new">Escolha um PIN de 4 números</label>
            <input
              id="pin-new"
              type="password"
              inputMode="numeric"
              maxLength={4}
              className="input input-big"
              placeholder="••••"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              autoFocus
            />
          </div>

          <div className="field">
            <label htmlFor="pin-confirm">Repita o PIN de 4 números</label>
            <input
              id="pin-confirm"
              type="password"
              inputMode="numeric"
              maxLength={4}
              className="input input-big"
              placeholder="••••"
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            />
          </div>

          {capability?.supported ? (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: 12,
                borderRadius: 14,
                background: 'var(--surface-muted)',
                border: '1px solid var(--border)',
                marginBottom: 14,
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div className="action-icon" style={{ width: 38, height: 38 }}>
                  {capability.hasFace && !capability.hasFingerprint ? (
                    <ScanFace size={18} />
                  ) : (
                    <Fingerprint size={18} />
                  )}
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                    Entrar com dedo ou rosto
                  </div>
                  <div className="muted" style={{ fontSize: '0.77rem' }}>
                    Disponível neste aparelho ({capability.label})
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={useBiometry}
                onChange={(e) => setUseBiometry(e.target.checked)}
                style={{ width: 20, height: 20, accentColor: '#00a86b' }}
              />
            </label>
          ) : (
            <div className="muted" style={{ marginBottom: 14, fontSize: '0.8rem' }}>
              Se este aparelho tiver digital ou rosto habilitados no sistema Android, o PIN já protege sua entrada e você poderá ativar a biometria na aba Conta.
            </div>
          )}

          {error && (
            <div className="alert alert-error" style={{ marginBottom: 12 }}>
              <span>{error}</span>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
              <CheckCircle2 size={18} />
              {saving ? 'Ativando proteção...' : 'Salvar PIN e Proteger App'}
            </button>
            {isFirstTimeSetup && (
              <button type="button" className="btn btn-secondary btn-full" onClick={onClose}>
                Deixar para depois
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
