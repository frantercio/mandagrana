import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  HelpCircle,
  Lock,
  LogOut,
  Save,
  Upload,
} from 'lucide-react';
import {
  disableAppLock,
  getAppLockConfig,
  getBiometryCapability,
  toggleBiometryOnExistingLock,
  type AppLockConfig,
  type BiometryCapability,
} from '../lib/appLock';
import { getRecoverySecret, skBytesFromIdentity } from '../lib/identity';
import { publishMyProfile } from '../lib/network';
import {
  dispatchAutoNotification,
  getNotificationPermissionState,
  getNotificationSettings,
  requestNotificationPermission,
  saveNotificationSettings,
} from '../lib/notifications';
import { clearAllLocalData, exportEncryptedBackup, importBackupFile, isEncryptedBackup } from '../lib/storage';
import type { AccountIdentity, NotificationSettings, UserProfile } from '../types';
import { Avatar } from './Avatar';
import { PinSetupModal } from './PinSetupModal';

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

  const [lockConfig, setLockConfig] = useState<AppLockConfig | null>(() => getAppLockConfig());
  const [bioCap, setBioCap] = useState<BiometryCapability | null>(null);
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [lockMsg, setLockMsg] = useState('');

  const [notifSettings, setNotifSettings] = useState<NotificationSettings>(() =>
    getNotificationSettings(),
  );
  const [notifPerm, setNotifPerm] = useState<'granted' | 'denied' | 'prompt' | 'unsupported'>(
    'prompt',
  );
  const [notifMsg, setNotifMsg] = useState('');

  useEffect(() => {
    void getBiometryCapability().then(setBioCap);
    void getNotificationPermissionState().then(setNotifPerm);
  }, []);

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

      <div className="card">
        <div className="section-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Fingerprint size={17} />
            Entrada com Biometria e PIN
          </span>
          <span
            className="muted"
            style={{
              fontWeight: 700,
              fontSize: '0.78rem',
              color: lockConfig ? 'var(--primary-dark)' : undefined,
            }}
          >
            {lockConfig ? 'Ativada' : 'Desativada'}
          </span>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          Proteja a entrada do app usando sua <strong>digital (dedo)</strong>,{' '}
          <strong>rosto</strong> ou um <strong>PIN de 4 números</strong>.
        </p>

        {lockMsg && (
          <div className="alert alert-success" style={{ marginBottom: 10 }}>
            <span>{lockMsg}</span>
          </div>
        )}

        {!lockConfig ? (
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => {
              setLockMsg('');
              setShowPinSetup(true);
            }}
          >
            <Lock size={17} />
            Ativar entrada com dedo, rosto e PIN
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {bioCap?.supported && (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: 10,
                  borderRadius: 12,
                  background: 'var(--surface-muted)',
                  border: '1px solid var(--border)',
                  cursor: 'pointer',
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                    Usar dedo ou rosto ao abrir
                  </div>
                  <div className="muted" style={{ fontSize: '0.76rem' }}>
                    {bioCap.label}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lockConfig.biometryEnabled}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    setLockMsg('');
                    try {
                      const updated = await toggleBiometryOnExistingLock(checked, profile.name);
                      setLockConfig(updated);
                      setLockMsg(
                        checked
                          ? 'Biometria (dedo/rosto) ativada!'
                          : 'Biometria desativada (PIN mantido).',
                      );
                    } catch (err) {
                      setError(
                        err instanceof Error ? err.message : 'Não foi possível alterar a biometria.',
                      );
                    }
                  }}
                  style={{ width: 20, height: 20, accentColor: '#00a86b' }}
                />
              </label>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setLockMsg('');
                  setShowPinSetup(true);
                }}
              >
                Trocar PIN
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  disableAppLock();
                  setLockConfig(null);
                  setLockMsg('Bloqueio na entrada desativado.');
                }}
              >
                Desativar bloqueio
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="section-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Bell size={17} />
            Notificações automáticas
          </span>
          <span
            className="muted"
            style={{
              fontWeight: 700,
              fontSize: '0.78rem',
              color: notifSettings.enabled && notifPerm === 'granted' ? 'var(--primary-dark)' : undefined,
            }}
          >
            {notifPerm === 'granted' && notifSettings.enabled ? 'No celular' : 'No app'}
          </span>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          Receba avisos na hora quando cair dinheiro, confirmar depósito ou chegar um recado.
        </p>

        {notifMsg && (
          <div className="alert alert-success" style={{ marginBottom: 10 }}>
            <span>{notifMsg}</span>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: 10,
              borderRadius: 12,
              background: 'var(--surface-muted)',
              border: '1px solid var(--border)',
              cursor: 'pointer',
            }}
          >
            <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>
              Avisar quando cair dinheiro ou depósito
            </span>
            <input
              type="checkbox"
              checked={notifSettings.notifyMoney}
              onChange={(e) => {
                const next = { ...notifSettings, notifyMoney: e.target.checked };
                setNotifSettings(next);
                saveNotificationSettings(next);
              }}
              style={{ width: 19, height: 19, accentColor: '#00a86b' }}
            />
          </label>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: 10,
              borderRadius: 12,
              background: 'var(--surface-muted)',
              border: '1px solid var(--border)',
              cursor: 'pointer',
            }}
          >
            <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>
              Avisar quando chegar recado privado
            </span>
            <input
              type="checkbox"
              checked={notifSettings.notifyChat}
              onChange={(e) => {
                const next = { ...notifSettings, notifyChat: e.target.checked };
                setNotifSettings(next);
                saveNotificationSettings(next);
              }}
              style={{ width: 19, height: 19, accentColor: '#00a86b' }}
            />
          </label>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: 10,
              borderRadius: 12,
              background: 'var(--surface-muted)',
              border: '1px solid var(--border)',
              cursor: 'pointer',
            }}
          >
            <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>
              Mostrar valores (R$) na tela bloqueada
            </span>
            <input
              type="checkbox"
              checked={notifSettings.showAmountInAlert}
              onChange={(e) => {
                const next = { ...notifSettings, showAmountInAlert: e.target.checked };
                setNotifSettings(next);
                saveNotificationSettings(next);
              }}
              style={{ width: 19, height: 19, accentColor: '#00a86b' }}
            />
          </label>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={async () => {
            setNotifMsg('');
            const res = await requestNotificationPermission();
            setNotifPerm(res);
            const next = { ...notifSettings, enabled: true };
            setNotifSettings(next);
            saveNotificationSettings(next);
            await dispatchAutoNotification({
              kind: 'info',
              title: 'Avisos ativos no MandaGrana!',
              body: 'Tudo certo! Você será avisado na hora quando receber dinheiro.',
            });
            setNotifMsg(
              res === 'granted'
                ? 'Notificação de teste enviada! Avisos ativos na barra do celular.'
                : 'Avisos no app ativos (permissão do sistema não liberada).',
            );
          }}
        >
          <Bell size={17} />
          {notifPerm === 'granted'
            ? 'Enviar notificação de teste'
            : 'Ativar avisos no celular e testar'}
        </button>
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

      {showPinSetup && (
        <PinSetupModal
          userName={profile.name}
          onClose={() => setShowPinSetup(false)}
          onSaved={() => {
            setLockConfig(getAppLockConfig());
            setShowPinSetup(false);
            setLockMsg('Entrada com PIN e biometria configurada!');
          }}
        />
      )}
    </>
  );
}
