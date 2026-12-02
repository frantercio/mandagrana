import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  HelpCircle,
  LogOut,
  Save,
  Upload,
} from 'lucide-react';
import { getRecoverySecret, skBytesFromIdentity } from '../lib/identity';
import { publishMyProfile } from '../lib/network';
import { clearAllLocalData, exportEncryptedBackup, importBackupFile, isEncryptedBackup } from '../lib/storage';
import type { AccountIdentity, UserProfile } from '../types';
import { Avatar } from './Avatar';

interface AccountTabProps {
  identity: AccountIdentity;
  profile: UserProfile;
  onUpdateProfile: (profile: UserProfile) => void;
  onOpenGuide: () => void;
  onLogout: () => void;
}

export function AccountTab({
  identity,
  profile,
  onUpdateProfile,
  onOpenGuide,
  onLogout,
}: AccountTabProps) {
  const [name, setName] = useState(profile.name);
  const [externalHandle, setExternalHandle] = useState(profile.externalHandle ?? '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  const [copiedCode, setCopiedCode] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [pendingRestoreJson, setPendingRestoreJson] = useState<string | null>(null);
  const [backupError, setBackupError] = useState('');
  const [confirmLogout, setConfirmLogout] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const recoverySecret = getRecoverySecret(identity);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Seu nome não pode ficar em branco.');
      return;
    }
    setError('');
    setSavedMsg('');
    setSaving(true);
    const updated: UserProfile = {
      ...profile,
      name: name.trim(),
      externalHandle: externalHandle.trim() || undefined,
    };
    try {
      await publishMyProfile(skBytesFromIdentity(identity), updated);
      onUpdateProfile(updated);
      setSavedMsg('Perfil atualizado e salvo na rede!');
    } catch {
      onUpdateProfile(updated);
      setSavedMsg('Salvo neste aparelho (será enviado à rede quando conectar).');
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadBackup() {
    setBackupError('');
    try {
      const json = await exportEncryptedBackup(backupPassword);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mandagrana-copia-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupPassword('');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Erro ao criar cópia protegida.');
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupError('');
    try {
      const txt = await file.text();
      if (isEncryptedBackup(txt)) {
        setPendingRestoreJson(txt);
        return;
      }
      await importBackupFile(txt);
      window.location.reload();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Arquivo inválido.');
    }
  }

  async function handleUnlockRestore(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingRestoreJson) return;
    setBackupError('');
    try {
      await importBackupFile(pendingRestoreJson, restorePassword);
      window.location.reload();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Senha incorreta.');
    }
  }

  function handleClearAndExit() {
    clearAllLocalData();
    onLogout();
  }

  return (
    <>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <Avatar name={profile.name} picture={profile.picture} size={52} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '1.08rem' }}>{profile.name}</div>
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              Conta ativa no seu aparelho
            </div>
          </div>
        </div>

        <form onSubmit={handleSaveProfile}>
          <div className="field">
            <label htmlFor="acc-name">Seu nome de exibição</label>
            <input
              id="acc-name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="acc-ext">
              Endereço de carteira externa (opcional)
            </label>
            <input
              id="acc-ext"
              className="input"
              placeholder="Ex: seunome@walletofsatoshi.com"
              value={externalHandle}
              onChange={(e) => setExternalHandle(e.target.value)}
            />
            <div className="muted" style={{ fontSize: '0.77rem' }}>
              Opcional: se você já usa um app parceiro como Wallet of Satoshi ou Alby, coloque seu endereço aqui para também poder gerar QR direto para lá.
            </div>
          </div>

          {error && (
            <div className="alert alert-error" style={{ marginBottom: 12 }}>
              <span>{error}</span>
            </div>
          )}
          {savedMsg && (
            <div className="alert alert-success" style={{ marginBottom: 12 }}>
              <span>{savedMsg}</span>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-full" disabled={saving}>
            <Save size={17} />
            {saving ? 'Salvando...' : 'Salvar alterações'}
          </button>
        </form>
      </div>

      <div className="card">
        <div className="section-title">Seu Código da Conta (para receber)</div>
        <p className="muted" style={{ marginTop: 0 }}>
          Pode mandar este código para qualquer pessoa te achar e transferir para você:
        </p>
        <div className="code-box" style={{ marginBottom: 10 }}>
          {identity.accountCode}
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={() => {
            navigator.clipboard.writeText(identity.accountCode);
            setCopiedCode(true);
            setTimeout(() => setCopiedCode(false), 2000);
          }}
        >
          {copiedCode ? <Check size={17} /> : <Copy size={17} />}
          {copiedCode ? 'Código copiado!' : 'Copiar meu Código da Conta'}
        </button>
      </div>

      <div className="card">
        <div className="section-title">Segurança e Cópia de Reserva</div>

        <div className="alert alert-warning" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Como não existe banco por trás, se você limpar o navegador ou perder o celular sem salvar uma cópia, seu saldo pode ser perdido. Faça uma cópia sempre que tiver saldo!
          </span>
        </div>

        <div style={{ marginBottom: 14 }}>
          <div style={{ fontWeight: 600, fontSize: '0.86rem', marginBottom: 6 }}>
            Código Secreto de Recuperação (nunca compartilhe!)
          </div>
          <div className={`code-box ${showSecret ? '' : 'blurred-secret'}`} style={{ marginBottom: 8 }}>
            {recoverySecret}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowSecret((v) => !v)}
            >
              {showSecret ? <EyeOff size={15} /> : <Eye size={15} />}
              {showSecret ? 'Esconder' : 'Revelar'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                navigator.clipboard.writeText(recoverySecret);
                setCopiedSecret(true);
                setTimeout(() => setCopiedSecret(false), 2000);
              }}
            >
              {copiedSecret ? <Check size={15} /> : <Copy size={15} />}
              {copiedSecret ? 'Copiado!' : 'Copiar segredo'}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="field" style={{ marginBottom: 2 }}>
            <label htmlFor="acc-bk-pass">Senha para proteger o arquivo de cópia</label>
            <input
              id="acc-bk-pass"
              type="password"
              className="input"
              placeholder="Mínimo 6 caracteres"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
            />
          </div>

          {backupError && (
            <div className="alert alert-error">
              <span>{backupError}</span>
            </div>
          )}

          <button type="button" className="btn btn-primary btn-full" onClick={() => void handleDownloadBackup()}>
            <Download size={17} />
            Baixar Cópia Protegida (Conta + Saldo)
          </button>

          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleRestoreFile}
          />
          {!pendingRestoreJson ? (
            <button
              type="button"
              className="btn btn-secondary btn-full"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={17} />
              Restaurar arquivo de cópia
            </button>
          ) : (
            <form onSubmit={handleUnlockRestore} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                type="password"
                className="input"
                placeholder="Digite a senha do arquivo de cópia"
                value={restorePassword}
                onChange={(e) => setRestorePassword(e.target.value)}
                autoFocus
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setPendingRestoreJson(null);
                    setRestorePassword('');
                  }}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Desbloquear e restaurar
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <button type="button" className="btn btn-secondary btn-full" onClick={onOpenGuide}>
          <HelpCircle size={17} />
          Como o sistema funciona (sem palavras difíceis)
        </button>

        {!confirmLogout ? (
          <button
            type="button"
            className="btn btn-danger btn-full"
            onClick={() => setConfirmLogout(true)}
          >
            <LogOut size={17} />
            Sair desta conta no aparelho
          </button>
        ) : (
          <div className="alert alert-error" style={{ flexDirection: 'column', gap: 10 }}>
            <span>
              Tem certeza? Isso apaga os dados deste navegador. Tenha certeza de já ter baixado sua Cópia Completa se tiver saldo!
            </span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, width: '100%' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setConfirmLogout(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleClearAndExit}
              >
                Sim, apagar e sair
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
