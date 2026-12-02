import { useRef, useState } from 'react';
import { ArrowRight, KeyRound, ShieldCheck, Upload } from 'lucide-react';
import { createNewIdentity, restoreIdentityFromSecret, skBytesFromIdentity } from '../lib/identity';
import { fetchContactProfile, publishMyProfile } from '../lib/network';
import { importBackupFile, isEncryptedBackup, lsSet, STORAGE_KEYS } from '../lib/storage';
import type { AccountIdentity, UserProfile } from '../types';

interface OnboardingProps {
  onComplete: (identity: AccountIdentity, profile: UserProfile) => void;
}

export function Onboarding({ onComplete }: OnboardingProps) {
  const [mode, setMode] = useState<'new' | 'restore'>('new');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [pendingBackupJson, setPendingBackupJson] = useState<string | null>(null);
  const [backupPassword, setBackupPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Digite seu nome ou apelido para continuar.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const identity = createNewIdentity();
      const profile: UserProfile = { name: cleanName };
      lsSet(STORAGE_KEYS.profile, profile);
      // Try publishing to the network, but don't block onboarding if offline
      try {
        await publishMyProfile(skBytesFromIdentity(identity), profile);
      } catch {
        // will sync later
      }
      onComplete(identity, profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar sua conta.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRestoreSecret(e: React.FormEvent) {
    e.preventDefault();
    if (!secret.trim()) {
      setError('Cole o seu código secreto de recuperação.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const identity = restoreIdentityFromSecret(secret);
      let profile: UserProfile = { name: 'Minha Conta' };
      try {
        const fetched = await fetchContactProfile(identity.pk);
        profile = {
          name: fetched.name || 'Minha Conta',
          picture: fetched.picture,
          externalHandle: fetched.externalHandle,
        };
      } catch {
        // fallback profile
      }
      lsSet(STORAGE_KEYS.profile, profile);
      onComplete(identity, profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código secreto inválido.');
    } finally {
      setLoading(false);
    }
  }

  async function handleFileRestore(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const text = await file.text();
      if (isEncryptedBackup(text)) {
        setPendingBackupJson(text);
        return;
      }
      await importBackupFile(text);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Arquivo de backup inválido.');
    }
  }

  async function handleUnlockBackup(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingBackupJson) return;
    setError('');
    try {
      await importBackupFile(pendingBackupJson, backupPassword);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Senha incorreta.');
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: 20,
        maxWidth: 460,
        margin: '0 auto',
      }}
    >
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div
          className="brand-mark"
          style={{ width: 56, height: 56, borderRadius: 18, fontSize: '1.5rem', margin: '0 auto 12px' }}
        >
          $
        </div>
        <h1 style={{ margin: '0 0 6px', fontSize: '1.7rem', fontWeight: 800 }}>MandaGrana</h1>
        <p className="muted" style={{ margin: 0, fontSize: '0.95rem' }}>
          Mande e receba dinheiro na hora, sem banco, sem CPF e sem burocracia.
        </p>
      </div>

      <div className="card">
        <div className="tabs-pill">
          <button
            type="button"
            className={`tab-pill-btn ${mode === 'new' ? 'active' : ''}`}
            onClick={() => {
              setMode('new');
              setError('');
            }}
          >
            Criar conta
          </button>
          <button
            type="button"
            className={`tab-pill-btn ${mode === 'restore' ? 'active' : ''}`}
            onClick={() => {
              setMode('restore');
              setError('');
            }}
          >
            Já tenho conta
          </button>
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 14 }}>
            <span>{error}</span>
          </div>
        )}

        {mode === 'new' ? (
          <form onSubmit={handleCreate}>
            <div className="field">
              <label htmlFor="onb-name">Como você quer aparecer para seus amigos?</label>
              <input
                id="onb-name"
                className="input"
                placeholder="Ex: Maria da Silva"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
            </div>

            <div className="alert alert-success" style={{ marginBottom: 16 }}>
              <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Sua conta nasce direto no seu aparelho. Ninguém pode bloquear seu dinheiro ou pedir seus documentos.
              </span>
            </div>

            <button className="btn btn-primary btn-full" type="submit" disabled={loading}>
              {loading ? 'Criando sua conta...' : 'Entrar agora'}
              <ArrowRight size={18} />
            </button>
          </form>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <form onSubmit={handleRestoreSecret}>
              <div className="field">
                <label htmlFor="onb-secret">Cole seu Código Secreto de Recuperação</label>
                <input
                  id="onb-secret"
                  className="input"
                  placeholder="Cole aqui o código que você guardou"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </div>
              <button className="btn btn-primary btn-full" type="submit" disabled={loading}>
                <KeyRound size={17} />
                {loading ? 'Buscando sua conta...' : 'Recuperar com código'}
              </button>
            </form>

            <div style={{ textAlign: 'center', fontSize: '0.8rem', color: '#6b7280' }}>ou</div>

            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleFileRestore}
            />
            {!pendingBackupJson ? (
              <button
                type="button"
                className="btn btn-secondary btn-full"
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={17} />
                Restaurar arquivo de cópia de segurança
              </button>
            ) : (
              <form onSubmit={handleUnlockBackup} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <input
                  type="password"
                  className="input"
                  placeholder="Digite a senha da sua cópia de segurança"
                  value={backupPassword}
                  onChange={(e) => setBackupPassword(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn btn-primary btn-full">
                  Desbloquear arquivo
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
