import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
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
  Globe,
  HelpCircle,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  disableAppLock,
  getAppLockConfig,
  getBiometryCapability,
  toggleBiometryOnExistingLock,
  updateLockPreferences,
  type AppLockConfig,
  type BiometryCapability,
} from '../lib/appLock';
import { formatBrl, unitsToBrl } from '../lib/currency';
import { assertSafeHttpsUrl } from '../lib/lnurl';
import { getRecoverySecret, skBytesFromIdentity } from '../lib/identity';
import {
  addNetworkRelay,
  checkRelaysStatus,
  getNetworkRelays,
  publishMyProfile,
  removeNetworkRelay,
  resetNetworkRelays,
} from '../lib/network';
import {
  dispatchAutoNotification,
  getNotificationPermissionState,
  getNotificationSettings,
  requestNotificationPermission,
  saveNotificationSettings,
} from '../lib/notifications';
import { normalizePixKey } from '../lib/pix';
import {
  clearAllLocalData,
  exportEncryptedBackup,
  importBackupFile,
  isEncryptedBackup,
  lsGet,
  lsSet,
  STORAGE_KEYS,
} from '../lib/storage';
import {
  addTrustedMint,
  getBalancesByMint,
  removeTrustedMint,
  setPreferredMint,
} from '../lib/wallet';
import type {
  AccountIdentity,
  MintBalanceInfo,
  NotificationSettings,
  RelayStatus,
  UserProfile,
} from '../types';
import { Avatar } from './Avatar';
import { PinSetupModal } from './PinSetupModal';

interface AccountTabProps {
  identity: AccountIdentity;
  profile: UserProfile;
  brlRate: number;
  requireAuthConfirm: (reason: string) => Promise<boolean>;
  onUpdateProfile: (profile: UserProfile) => void;
  onRelaysChanged: () => void;
  onOpenGuide: () => void;
  onLogout: () => void;
}

export function AccountTab({
  identity,
  profile,
  brlRate,
  requireAuthConfirm,
  onUpdateProfile,
  onRelaysChanged,
  onOpenGuide,
  onLogout,
}: AccountTabProps) {
  const [name, setName] = useState(profile.name);
  const [externalHandle, setExternalHandle] = useState(profile.externalHandle ?? '');
  const [pixKey, setPixKey] = useState(profile.pixKey ?? '');
  const [acceptsPixExchange, setAcceptsPixExchange] = useState(Boolean(profile.acceptsPixExchange));
  const [pixBridgeUrl, setPixBridgeUrl] = useState(() =>
    lsGet<string>(STORAGE_KEYS.pixBridgeUrl, ''),
  );
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  const [copiedCode, setCopiedCode] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [backupPasswordConfirm, setBackupPasswordConfirm] = useState('');
  const [showBackupPass, setShowBackupPass] = useState(false);
  const [backupSuccess, setBackupSuccess] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [restorePassword, setRestorePassword] = useState('');
  const [pendingRestoreJson, setPendingRestoreJson] = useState<string | null>(null);
  const [showPasteRestore, setShowPasteRestore] = useState(false);
  const [pasteRestoreText, setPasteRestoreText] = useState('');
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

  // Relays state
  const [relays, setRelays] = useState<string[]>(() => getNetworkRelays());
  const [relayStatuses, setRelayStatuses] = useState<RelayStatus[]>([]);
  const [testingRelays, setTestingRelays] = useState(false);
  const [newRelayInput, setNewRelayInput] = useState('');
  const [relayError, setRelayError] = useState('');

  // Mints state
  const [mints, setMints] = useState<MintBalanceInfo[]>(() => getBalancesByMint());
  const [newMintInput, setNewMintInput] = useState('');
  const [addingMint, setAddingMint] = useState(false);
  const [mintMsg, setMintMsg] = useState('');
  const [mintError, setMintError] = useState('');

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

    let normalizedPix: string | undefined;
    if (pixKey.trim()) {
      try {
        normalizedPix = normalizePixKey(pixKey);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Chave Pix inválida.');
        return;
      }
    }

    const cleanBridge = pixBridgeUrl.trim();
    if (cleanBridge) {
      try {
        assertSafeHttpsUrl(cleanBridge);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'URL de ponte Pix inválida (use HTTPS).');
        return;
      }
    }
    lsSet(STORAGE_KEYS.pixBridgeUrl, cleanBridge);

    setSaving(true);
    const updated: UserProfile = {
      ...profile,
      name: name.trim(),
      externalHandle: externalHandle.trim() || undefined,
      pixKey: normalizedPix,
      acceptsPixExchange: Boolean(normalizedPix && acceptsPixExchange),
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

  async function buildProtectedBackupJson(): Promise<string> {
    if (backupPassword.trim().length < 6) {
      throw new Error('Crie uma senha de pelo menos 6 caracteres para proteger o arquivo.');
    }
    if (backupPassword !== backupPasswordConfirm) {
      throw new Error('As duas senhas digitadas não são iguais.');
    }
    return exportEncryptedBackup(backupPassword);
  }

  async function handleDownloadBackup() {
    setBackupError('');
    setBackupSuccess('');
    setBackupBusy(true);
    try {
      const json = await buildProtectedBackupJson();
      const fileName = `mandagrana-copia-${new Date().toISOString().slice(0, 10)}.json`;

      if (Capacitor.isNativePlatform()) {
        const written = await Filesystem.writeFile({
          path: fileName,
          data: json,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        // Also try saving a persistent copy in Documents/MandaGrana when allowed
        try {
          await Filesystem.writeFile({
            path: `MandaGrana/${fileName}`,
            data: json,
            directory: Directory.Documents,
            encoding: Encoding.UTF8,
            recursive: true,
          });
        } catch {
          // ignore Documents permission restrictions; Share sheet still lets user save anywhere
        }
        await Share.share({
          title: 'Cópia Protegida MandaGrana',
          dialogTitle: 'Escolha onde salvar seu arquivo de cópia protegida',
          files: [written.uri],
        });
        setBackupSuccess('Cópia protegida por senha gerada com sucesso!');
      } else {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        setBackupSuccess('Arquivo protegido baixado com sucesso!');
      }

      setBackupPassword('');
      setBackupPasswordConfirm('');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Erro ao criar cópia protegida.');
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleCopyEncryptedBackup() {
    setBackupError('');
    setBackupSuccess('');
    setBackupBusy(true);
    try {
      const json = await buildProtectedBackupJson();
      await navigator.clipboard.writeText(json);
      setBackupPassword('');
      setBackupPasswordConfirm('');
      setBackupSuccess('Texto da cópia protegida copiado! Cole em um local seguro.');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Erro ao gerar cópia protegida.');
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleRestoreContent(txt: string) {
    setBackupError('');
    try {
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

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const txt = await file.text();
    await handleRestoreContent(txt);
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

          <div className="field">
            <label htmlFor="acc-pix">
              Sua Chave Pix (opcional, para troca com amigos)
            </label>
            <input
              id="acc-pix"
              className="input"
              placeholder="CPF, e-mail, +55 celular ou chave aleatória"
              value={pixKey}
              onChange={(e) => setPixKey(e.target.value)}
            />
          </div>

          {pixKey.trim() && (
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
                marginBottom: 14,
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.86rem' }}>
                  Aceitar pedidos de depósito via Pix
                </div>
                <div className="muted" style={{ fontSize: '0.75rem' }}>
                  Amigos podem te mandar Pix no banco e você libera o saldo aqui após conferir.
                </div>
              </div>
              <input
                type="checkbox"
                checked={acceptsPixExchange}
                onChange={(e) => setAcceptsPixExchange(e.target.checked)}
                style={{ width: 19, height: 19, accentColor: '#00a86b' }}
              />
            </label>
          )}

          <div className="field">
            <label htmlFor="acc-bridge">
              Link de Ponte Pix automática (opcional)
            </label>
            <input
              id="acc-bridge"
              className="input"
              placeholder="https://sua-ponte-pix.exemplo/deposito"
              value={pixBridgeUrl}
              onChange={(e) => setPixBridgeUrl(e.target.value)}
            />
            <div className="muted" style={{ fontSize: '0.76rem' }}>
              Opcional: se você usa uma ponte Pix automática própria ou parceira (HTTPS), cole o endereço aqui.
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
              onClick={async () => {
                if (showSecret) {
                  setShowSecret(false);
                  return;
                }
                const ok = await requireAuthConfirm('Revelar seu Código Secreto de Recuperação');
                if (ok) setShowSecret(true);
              }}
            >
              {showSecret ? <EyeOff size={15} /> : <Eye size={15} />}
              {showSecret ? 'Esconder' : 'Revelar'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                const ok = await requireAuthConfirm('Copiar seu Código Secreto de Recuperação');
                if (!ok) return;
                void navigator.clipboard.writeText(recoverySecret);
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
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 12px',
              borderRadius: 12,
              background: 'var(--primary-soft)',
              color: '#065f46',
              fontSize: '0.84rem',
              fontWeight: 700,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={16} />
              Proteção por senha no arquivo
            </span>
            <span>Ativada</span>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="acc-bk-pass">Senha para proteger o arquivo de cópia</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="acc-bk-pass"
                type={showBackupPass ? 'text' : 'password'}
                className="input"
                placeholder="Mínimo 6 caracteres"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowBackupPass((v) => !v)}
                aria-label={showBackupPass ? 'Esconder senha' : 'Mostrar senha'}
              >
                {showBackupPass ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="field" style={{ marginBottom: 2 }}>
            <label htmlFor="acc-bk-pass-confirm">Confirme a senha da cópia</label>
            <input
              id="acc-bk-pass-confirm"
              type={showBackupPass ? 'text' : 'password'}
              className="input"
              placeholder="Repita a senha digitada acima"
              value={backupPasswordConfirm}
              onChange={(e) => setBackupPasswordConfirm(e.target.value)}
            />
          </div>

          {backupError && (
            <div className="alert alert-error">
              <span>{backupError}</span>
            </div>
          )}

          {backupSuccess && (
            <div className="alert alert-success">
              <span>{backupSuccess}</span>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => void handleDownloadBackup()}
            disabled={backupBusy}
          >
            <Download size={17} />
            {backupBusy ? 'Gerando cópia...' : 'Salvar / Baixar Cópia Protegida'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm btn-full"
            onClick={() => void handleCopyEncryptedBackup()}
            disabled={backupBusy}
          >
            <Copy size={15} />
            Copiar texto da cópia protegida
          </button>

          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleRestoreFile}
          />
          {!pendingRestoreJson ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={15} />
                  Restaurar arquivo
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowPasteRestore((v) => !v)}
                >
                  Colar cópia
                </button>
              </div>
              {showPasteRestore && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="textarea"
                    rows={3}
                    placeholder="Cole aqui o texto da cópia de segurança..."
                    value={pasteRestoreText}
                    onChange={(e) => setPasteRestoreText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleRestoreContent(pasteRestoreText)}
                  >
                    Avançar para restaurar
                  </button>
                </div>
              )}
            </>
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
                  Pedir confirmação antes de enviar
                </div>
                <div className="muted" style={{ fontSize: '0.76rem' }}>
                  Exige biometria ou PIN para transferir, pagar QR ou ver o segredo.
                </div>
              </div>
              <input
                type="checkbox"
                checked={lockConfig.requireAuthForActions !== false}
                onChange={(e) => {
                  const updated = updateLockPreferences({ requireAuthForActions: e.target.checked });
                  if (updated) setLockConfig(updated);
                }}
                style={{ width: 20, height: 20, accentColor: '#00a86b' }}
              />
            </label>

            <div className="field" style={{ marginBottom: 2 }}>
              <label htmlFor="acc-autolock">Bloquear automaticamente ao sair do app</label>
              <select
                id="acc-autolock"
                className="input"
                value={String(lockConfig.autoLockSeconds ?? 45)}
                onChange={(e) => {
                  const sec = Number(e.target.value);
                  const updated = updateLockPreferences({ autoLockSeconds: sec });
                  if (updated) {
                    setLockConfig(updated);
                    setLockMsg('Tempo de bloqueio atualizado!');
                  }
                }}
              >
                <option value="0">Imediatamente ao minimizar</option>
                <option value="45">Após 45 segundos (padrão)</option>
                <option value="180">Após 3 minutos</option>
                <option value="300">Após 5 minutos</option>
                <option value="-1">Somente quando fechar e abrir o app</option>
              </select>
            </div>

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

        {Capacitor.isNativePlatform() && (
          <div className="alert alert-warning" style={{ marginBottom: 10 }}>
            <span style={{ fontSize: '0.78rem' }}>
              Dica no Android: para continuar recebendo avisos com a tela apagada, deixe a bateria do
              MandaGrana como <strong>Sem restrições</strong> nas configurações do aparelho.
            </span>
          </div>
        )}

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

      <div className="card">
        <div className="section-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Globe size={17} />
            Servidores de Rede ({relays.length})
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={testingRelays}
            onClick={async () => {
              setTestingRelays(true);
              try {
                const statuses = await checkRelaysStatus();
                setRelayStatuses(statuses);
              } finally {
                setTestingRelays(false);
              }
            }}
          >
            <RefreshCw size={14} className={testingRelays ? 'spin' : ''} />
            Testar
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          {relays.map((url) => {
            const st = relayStatuses.find((s) => s.url === url);
            return (
              <div
                key={url}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 12,
                  background: 'var(--surface-muted)',
                  border: '1px solid var(--border)',
                  fontSize: '0.82rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span
                    className={`status-dot ${st ? (st.ok ? 'online' : '') : 'connecting'}`}
                    style={st && !st.ok ? { background: '#ef4444' } : undefined}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {url.replace(/^wss:\/\//, '')}
                  </span>
                  {st && (
                    <span className="muted" style={{ fontSize: '0.72rem' }}>
                      {st.ok ? `${st.latencyMs}ms` : 'offline'}
                    </span>
                  )}
                </div>
                {relays.length > 1 && (
                  <button
                    type="button"
                    className="close-btn"
                    style={{ width: 28, height: 28 }}
                    title="Remover servidor"
                    onClick={() => {
                      setRelayError('');
                      try {
                        setRelays(removeNetworkRelay(url));
                        onRelaysChanged();
                      } catch (err) {
                        setRelayError(err instanceof Error ? err.message : 'Erro ao remover.');
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {relayError && (
          <div className="alert alert-error" style={{ marginBottom: 8 }}>
            <span>{relayError}</span>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input
            className="input"
            placeholder="wss://novo-servidor.exemplo"
            value={newRelayInput}
            onChange={(e) => setNewRelayInput(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setRelayError('');
              try {
                setRelays(addNetworkRelay(newRelayInput));
                setNewRelayInput('');
                onRelaysChanged();
              } catch (err) {
                setRelayError(err instanceof Error ? err.message : 'Servidor inválido.');
              }
            }}
          >
            <Plus size={15} />
            Adicionar
          </button>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm btn-full"
          onClick={() => {
            setRelayError('');
            setRelays(resetNetworkRelays());
            setRelayStatuses([]);
            onRelaysChanged();
          }}
        >
          <RotateCcw size={14} />
          Restaurar servidores padrão
        </button>
      </div>

      <div className="card">
        <div className="section-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Server size={17} />
            Servidores de Custódia ({mints.length})
          </span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Se o servidor principal cair, depósitos usam automaticamente o servidor reserva.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
          {mints.map((m) => (
            <div
              key={m.mintUrl}
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: m.isPreferred ? 'var(--primary-soft)' : 'var(--surface-muted)',
                border: `1px solid ${m.isPreferred ? 'var(--primary)' : 'var(--border)'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '0.84rem',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {m.mintUrl.replace(/^https:\/\//, '')}
                </div>
                <div className="muted" style={{ fontSize: '0.76rem' }}>
                  Saldo: <strong>{formatBrl(unitsToBrl(m.units, brlRate))}</strong>
                  {m.isPreferred ? ' • Preferido' : ''}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                {!m.isPreferred && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setMintError('');
                      setMintMsg('');
                      setPreferredMint(m.mintUrl);
                      setMints(getBalancesByMint());
                      setMintMsg('Servidor preferido para novos depósitos atualizado.');
                    }}
                  >
                    Usar
                  </button>
                )}
                {!m.isDefault && (
                  <button
                    type="button"
                    className="close-btn"
                    style={{ width: 30, height: 30 }}
                    title="Remover servidor"
                    onClick={() => {
                      setMintError('');
                      setMintMsg('');
                      try {
                        removeTrustedMint(m.mintUrl);
                        setMints(getBalancesByMint());
                      } catch (err) {
                        setMintError(err instanceof Error ? err.message : 'Erro ao remover.');
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {mintError && (
          <div className="alert alert-error" style={{ marginBottom: 8 }}>
            <span>{mintError}</span>
          </div>
        )}
        {mintMsg && (
          <div className="alert alert-success" style={{ marginBottom: 8 }}>
            <span>{mintMsg}</span>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            placeholder="https://mint-reserva.exemplo"
            value={newMintInput}
            onChange={(e) => setNewMintInput(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={addingMint}
            onClick={async () => {
              if (!newMintInput.trim()) return;
              setMintError('');
              setMintMsg('');
              setAddingMint(true);
              try {
                await addTrustedMint(newMintInput);
                setMints(getBalancesByMint());
                setNewMintInput('');
                setMintMsg('Servidor reserva validado e adicionado!');
              } catch (err) {
                setMintError(err instanceof Error ? err.message : 'Servidor inválido.');
              } finally {
                setAddingMint(false);
              }
            }}
          >
            <Plus size={15} />
            {addingMint ? 'Validando...' : 'Adicionar'}
          </button>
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
