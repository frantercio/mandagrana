import { App as CapacitorApp } from '@capacitor/app';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Home, Send, User, Users, CheckCircle2, RefreshCw } from 'lucide-react';
import { AccountTab } from './components/AccountTab';
import { AuthConfirmModal } from './components/AuthConfirmModal';
import { ContactsTab } from './components/ContactsTab';
import { DepositModal } from './components/DepositModal';
import { GuideModal } from './components/GuideModal';
import { HomeTab } from './components/HomeTab';
import { LockScreen } from './components/LockScreen';
import { NotificationsModal } from './components/NotificationsModal';
import { Onboarding } from './components/Onboarding';
import { PayExternalModal } from './components/PayExternalModal';
import { PinSetupModal } from './components/PinSetupModal';
import { PixRequestsModal } from './components/PixRequestsModal';
import { QrScannerModal } from './components/QrScannerModal';
import { ReceiptModal } from './components/ReceiptModal';
import { ReceiveModal } from './components/ReceiveModal';
import { TransferTab } from './components/TransferTab';
import {
  getAppLockConfig,
  getAutoLockSeconds,
  shouldConfirmSensitiveAction,
} from './lib/appLock';
import { formatBrl, getCachedBrlRate, refreshBrlRate, unitsToBrl } from './lib/currency';
import { loadSavedIdentity, parseRecipientInput, skBytesFromIdentity } from './lib/identity';
import { isExternalHandle, isPaymentCode } from './lib/lnurl';
import {
  checkNetworkHealth,
  fetchIncomingMessages,
  fetchProfilesBatch,
  subscribeIncomingMessages,
  type IncomingEnvelope,
} from './lib/network';
import {
  clearNotificationHistory,
  dispatchAutoNotification,
  getNotificationHistory,
  markAllNotificationsRead,
  requestNotificationPermission,
} from './lib/notifications';
import { looksLikePixCode } from './lib/pix';
import { lsGet, lsSet, STORAGE_KEYS } from './lib/storage';
import {
  hasPersistedAccount,
  initAndUnlockVault,
  lockVaultInMemory,
} from './lib/vault';
import {
  checkAndCreditDeposit,
  claimDigitalMoney,
  getPendingDeposits,
  getPendingPixWithdrawals,
  getTotalBalanceUnits,
  recoverPendingOutboundTransfers,
  removePendingPixWithdrawal,
} from './lib/wallet';
import type {
  AccountIdentity,
  AppNotificationItem,
  ChatEntry,
  Contact,
  IncomingPixRequest,
  PendingDeposit,
  PendingPixWithdrawal,
  TransactionRecord,
  UserProfile,
} from './types';

type Tab = 'home' | 'transfer' | 'contacts' | 'account';

export default function App() {
  const [vaultReady, setVaultReady] = useState(false);
  const [identity, setIdentity] = useState<AccountIdentity | null>(null);
  const [locked, setLocked] = useState<boolean>(() =>
    Boolean(hasPersistedAccount() && getAppLockConfig()),
  );
  const [showFirstPinSetup, setShowFirstPinSetup] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(() =>
    lsGet<UserProfile>(STORAGE_KEYS.profile, { name: 'Minha Conta' }),
  );
  const [tab, setTab] = useState<Tab>('home');
  const [online, setOnline] = useState<boolean>(false);
  const [brlRate, setBrlRate] = useState<number>(() => getCachedBrlRate());
  const [balanceUnits, setBalanceUnits] = useState<number>(0);
  const [hideBalance, setHideBalance] = useState<boolean>(() =>
    lsGet<boolean>(STORAGE_KEYS.hideBalance, false),
  );
  const [contacts, setContacts] = useState<Contact[]>(() =>
    lsGet<Contact[]>(STORAGE_KEYS.contacts, []),
  );
  const [transactions, setTransactions] = useState<TransactionRecord[]>(() =>
    lsGet<TransactionRecord[]>(STORAGE_KEYS.transactions, []),
  );
  const [pendingDeposits, setPendingDeposits] = useState<PendingDeposit[]>(() =>
    getPendingDeposits(),
  );
  const [pendingPixWithdrawals, setPendingPixWithdrawals] = useState<PendingPixWithdrawal[]>(() =>
    getPendingPixWithdrawals(),
  );
  const [chatEntries, setChatEntries] = useState<ChatEntry[]>(() =>
    lsGet<ChatEntry[]>(STORAGE_KEYS.chatEntries, []),
  );
  const [notifications, setNotifications] = useState<AppNotificationItem[]>(() =>
    getNotificationHistory(),
  );
  const [pixRequests, setPixRequests] = useState<IncomingPixRequest[]>(() =>
    lsGet<IncomingPixRequest[]>(STORAGE_KEYS.incomingPixRequests, []),
  );
  const [showNotifications, setShowNotifications] = useState(false);
  const [showPixRequests, setShowPixRequests] = useState(false);

  const [syncingInbox, setSyncingInbox] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [showDeposit, setShowDeposit] = useState<PendingDeposit | null | 'new'>(null);
  const [showReceive, setShowReceive] = useState(false);
  const [showPayExternal, setShowPayExternal] = useState(false);
  const [payExternalInitialCode, setPayExternalInitialCode] = useState('');
  const [showHomeScanner, setShowHomeScanner] = useState(false);
  const [selectedReceiptTx, setSelectedReceiptTx] = useState<TransactionRecord | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [relaysVersion, setRelaysVersion] = useState(0);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<{
    reason: string;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const [transferPrefill, setTransferPrefill] = useState<{
    recipientRaw?: string;
    contact?: Contact;
    amountBrl?: number;
    memo?: string;
    fromLink?: boolean;
  } | null>(null);

  const syncingRef = useRef(false);

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? '' : curr));
    }, 4500);
  }, []);

  const refreshWalletSnapshot = useCallback(() => {
    setBalanceUnits(getTotalBalanceUnits());
    setPendingDeposits(getPendingDeposits());
    setPendingPixWithdrawals(getPendingPixWithdrawals());
  }, []);

  const requireAuthConfirm = useCallback((reason: string): Promise<boolean> => {
    if (!shouldConfirmSensitiveAction()) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      setAuthPrompt({ reason, resolve });
    });
  }, []);

  const saveContact = useCallback((contact: Contact) => {
    setContacts((prev) => {
      const idx = prev.findIndex((c) => c.pk === contact.pk);
      const next =
        idx >= 0
          ? prev.map((c, i) => (i === idx ? { ...c, ...contact } : c))
          : [contact, ...prev];
      lsSet(STORAGE_KEYS.contacts, next);
      return next;
    });
  }, []);

  const addTransaction = useCallback((tx: TransactionRecord) => {
    setTransactions((prev) => {
      if (prev.some((t) => t.id === tx.id)) return prev;
      const next = [tx, ...prev].sort((a, b) => b.createdAt - a.createdAt);
      lsSet(STORAGE_KEYS.transactions, next);
      return next;
    });
  }, []);

  const addChatEntry = useCallback((entry: ChatEntry) => {
    setChatEntries((prev) => {
      if (prev.some((m) => m.id === entry.id)) return prev;
      const next = [...prev, entry];
      lsSet(STORAGE_KEYS.chatEntries, next);
      return next;
    });
  }, []);

  const notifyAndToast = useCallback(
    async (input: {
      id?: string;
      kind: 'money' | 'deposit' | 'chat' | 'info';
      title: string;
      body: string;
      privateBody?: string;
      toastText?: string;
    }) => {
      if (input.toastText) showNotice(input.toastText);
      const updated = await dispatchAutoNotification(input);
      setNotifications(updated);
    },
    [showNotice],
  );

  const processEnvelopes = useCallback(
    async (envelopes: IncomingEnvelope[]) => {
      if (!envelopes.length) return;
      const processed = new Set(lsGet<string[]>(STORAGE_KEYS.processedIds, []));
      const newEnvelopes = envelopes.filter((e) => !processed.has(e.id));
      if (newEnvelopes.length === 0) return;

      const senderPks = [...new Set(newEnvelopes.map((e) => e.senderPk))];
      const profiles = await fetchProfilesBatch(senderPks);

      for (const env of newEnvelopes) {
        const sender = profiles.get(env.senderPk);
        if (sender) saveContact(sender);
        const senderName = sender?.name || 'Amigo da rede';

        if (env.transfer) {
          try {
            const claimed = await claimDigitalMoney(env.transfer.token);
            const brl = unitsToBrl(claimed.units, brlRate);
            const brlStr = formatBrl(brl);
            addTransaction({
              id: env.transfer.transferId || env.id,
              type: 'received',
              status: 'confirmed',
              amountUnits: claimed.units,
              amountBrlSnapshot: brl,
              counterpartyPk: env.senderPk,
              counterpartyName: senderName,
              memo: env.transfer.memo,
              createdAt: env.createdAt,
            });
            addChatEntry({
              id: env.id,
              peerPk: env.senderPk,
              direction: 'in',
              text: env.transfer.memo || '',
              amountUnits: claimed.units,
              amountBrl: brl,
              createdAt: env.createdAt,
            });
            await notifyAndToast({
              id: `rx-${env.id}`,
              kind: 'money',
              title: `Você recebeu ${brlStr}!`,
              body: `${senderName} te mandou ${brlStr}${env.transfer.memo ? ` — "${env.transfer.memo}"` : ''}`,
              privateBody: `Você recebeu uma nova transferência de ${senderName}.`,
              toastText: `Você recebeu ${brlStr} de ${senderName}!`,
            });
          } catch {
            // token invalid, untrusted mint, or already claimed
          }
        } else if (env.chat) {
          addChatEntry({
            id: env.chat.msgId || env.id,
            peerPk: env.senderPk,
            direction: 'in',
            text: env.chat.text,
            createdAt: env.createdAt,
          });
          await notifyAndToast({
            id: `chat-${env.id}`,
            kind: 'chat',
            title: `Recado de ${senderName}`,
            body: env.chat.text.slice(0, 110),
            privateBody: `Você recebeu uma nova mensagem privada.`,
          });
        } else if (env.pixDeposit) {
          const reqItem: IncomingPixRequest = {
            id: env.id,
            requestId: env.pixDeposit.requestId,
            txid: env.pixDeposit.txid,
            senderPk: env.senderPk,
            senderName,
            amountBrl: env.pixDeposit.amountBrl,
            amountUnits: env.pixDeposit.amountUnits,
            pixKeyUsed: env.pixDeposit.pixKeyUsed,
            createdAt: env.createdAt,
            status: 'pending',
          };
          setPixRequests((prev) => {
            if (prev.some((x) => x.requestId === reqItem.requestId)) return prev;
            const next = [reqItem, ...prev];
            lsSet(STORAGE_KEYS.incomingPixRequests, next);
            return next;
          });
          await notifyAndToast({
            id: `pixreq-${env.id}`,
            kind: 'money',
            title: `Pedido de Pix: ${formatBrl(env.pixDeposit.amountBrl)}`,
            body: `${senderName} avisou um Pix (${env.pixDeposit.txid}). Confira no seu banco antes de liberar.`,
            privateBody: `${senderName} enviou um pedido de recarga via Pix para você conferir.`,
            toastText: `${senderName} avisou um Pix de ${formatBrl(env.pixDeposit.amountBrl)} — confira no banco!`,
          });
        } else if (env.pixWithdraw) {
          const reqItem: IncomingPixRequest = {
            id: env.id,
            kind: 'withdraw',
            requestId: env.pixWithdraw.requestId,
            txid: env.pixWithdraw.txid,
            senderPk: env.senderPk,
            senderName,
            amountBrl: env.pixWithdraw.amountBrl,
            amountUnits: env.pixWithdraw.amountUnits,
            pixKeyUsed: env.pixWithdraw.destinationPixKey,
            token: env.pixWithdraw.token,
            createdAt: env.createdAt,
            status: 'pending',
          };
          setPixRequests((prev) => {
            if (prev.some((x) => x.requestId === reqItem.requestId)) return prev;
            const next = [reqItem, ...prev];
            lsSet(STORAGE_KEYS.incomingPixRequests, next);
            return next;
          });
          await notifyAndToast({
            id: `pixwd-${env.id}`,
            kind: 'money',
            title: `Pedido de saque Pix: ${formatBrl(env.pixWithdraw.amountBrl)}`,
            body: `${senderName} pediu um Pix para ${env.pixWithdraw.destinationPixKey}. Confira antes de enviar.`,
            privateBody: `${senderName} enviou um pedido de saque Pix para você conferir.`,
            toastText: `${senderName} pediu saque Pix de ${formatBrl(env.pixWithdraw.amountBrl)}!`,
          });
        } else if (env.pixWithdrawDeclined) {
          const match = getPendingPixWithdrawals().find(
            (w) => w.requestId === env.pixWithdrawDeclined?.requestId,
          );
          if (match) {
            try {
              const reclaimed = await claimDigitalMoney(match.token);
              removePendingPixWithdrawal(match.requestId);
              const brlStr = formatBrl(unitsToBrl(reclaimed.units, brlRate));
              await notifyAndToast({
                id: `pixwd-ref-${env.id}`,
                kind: 'info',
                title: 'Saque Pix devolvido ao saldo',
                body: `${senderName} recusou o pedido de saque e ${brlStr} voltou para sua conta.`,
                privateBody: 'Um pedido de saque Pix foi recusado e o valor voltou ao seu saldo.',
                toastText: `Saque recusado por ${senderName}: ${brlStr} voltou ao saldo!`,
              });
            } catch {
              removePendingPixWithdrawal(match.requestId);
            }
          }
        } else if (env.plainText) {
          addChatEntry({
            id: env.id,
            peerPk: env.senderPk,
            direction: 'in',
            text: env.plainText,
            createdAt: env.createdAt,
          });
          await notifyAndToast({
            id: `msg-${env.id}`,
            kind: 'chat',
            title: `Mensagem de ${senderName}`,
            body: env.plainText.slice(0, 110),
            privateBody: `Você recebeu uma nova mensagem privada.`,
          });
        }

        processed.add(env.id);
      }

      lsSet(STORAGE_KEYS.processedIds, [...processed].slice(-5000));
      refreshWalletSnapshot();
    },
    [brlRate, saveContact, addTransaction, addChatEntry, notifyAndToast, refreshWalletSnapshot],
  );

  const syncInbox = useCallback(async () => {
    if (!identity || syncingRef.current) return;
    syncingRef.current = true;
    setSyncingInbox(true);

    try {
      const lastSync = lsGet<number>(STORAGE_KEYS.lastInboxSync, 0);
      // NIP-59 outer gift-wrap timestamps can be jittered up to ~2 days in the past
      const sinceUnix = lastSync > 0 ? Math.max(0, lastSync - 3 * 86400) : undefined;
      const envelopes = await fetchIncomingMessages(
        skBytesFromIdentity(identity),
        identity.pk,
        sinceUnix,
      );
      setOnline(true);
      lsSet(STORAGE_KEYS.lastInboxSync, Math.floor(Date.now() / 1000));
      await processEnvelopes(envelopes);
    } catch {
      // ignore transient network failures
    } finally {
      syncingRef.current = false;
      setSyncingInbox(false);
    }
  }, [identity, processEnvelopes]);

  // Boot encrypted vault (if locked, defer decryption until LockScreen unlocks)
  useEffect(() => {
    let active = true;
    async function boot() {
      if (hasPersistedAccount() && !getAppLockConfig()) {
        await initAndUnlockVault();
        if (!active) return;
        setIdentity(loadSavedIdentity());
        refreshWalletSnapshot();
      }
      if (active) setVaultReady(true);
    }
    void boot();
    return () => {
      active = false;
    };
  }, [refreshWalletSnapshot]);

  // Listen for Service Worker update availability (PWA)
  useEffect(() => {
    const onSwUpdate = () => setSwUpdateAvailable(true);
    window.addEventListener('mandagrana:sw-update', onSwUpdate);
    return () => window.removeEventListener('mandagrana:sw-update', onSwUpdate);
  }, []);

  // Check URL params (?para=...&valor=...&msg=...) once logged in
  useEffect(() => {
    if (!identity) return;
    const params = new URLSearchParams(window.location.search);
    const para = params.get('para');
    if (para) {
      const valor = params.get('valor');
      const msg = params.get('msg') ?? undefined;
      setTransferPrefill({
        recipientRaw: para,
        amountBrl: valor && Number(valor) > 0 ? Number(valor) : undefined,
        memo: msg,
        fromLink: true,
      });
      setTab('transfer');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [identity]);

  // Initial rate + health
  useEffect(() => {
    void refreshBrlRate().then(setBrlRate);
    void checkNetworkHealth().then(setOnline);
  }, [relaysVersion]);

  // Real-time live subscription + periodic sync + pending deposit/outbound recovery
  useEffect(() => {
    if (!identity || locked) return;
    void syncInbox();

    void recoverPendingOutboundTransfers().then((recovered) => {
      if (recovered > 0) {
        const brlStr = formatBrl(unitsToBrl(recovered, brlRate));
        refreshWalletSnapshot();
        void notifyAndToast({
          kind: 'info',
          title: 'Valor devolvido ao saldo',
          body: `${brlStr} de uma transferência não enviada voltou para a sua conta.`,
          privateBody: 'Um valor não enviado voltou para o seu saldo.',
          toastText: `Transferência interrompida recuperada: ${brlStr} voltou ao seu saldo.`,
        });
      }
    });

    const checkPendingDepositsNow = () => {
      const pending = getPendingDeposits();
      for (const dep of pending) {
        void checkAndCreditDeposit(dep)
          .then((res) => {
            if (res.status === 'paid') {
              const brl = unitsToBrl(res.unitsCredited, brlRate);
              const brlStr = formatBrl(brl);
              addTransaction({
                id: `dep-${dep.quoteId}`,
                type: 'deposit',
                status: 'confirmed',
                amountUnits: res.unitsCredited,
                amountBrlSnapshot: brl,
                createdAt: Math.floor(Date.now() / 1000),
              });
              refreshWalletSnapshot();
              void notifyAndToast({
                id: `dep-${dep.quoteId}`,
                kind: 'deposit',
                title: 'Depósito confirmado!',
                body: `${brlStr} já está disponível no seu saldo.`,
                privateBody: 'Seu depósito foi confirmado e já está disponível.',
                toastText: `Depósito de ${brlStr} confirmado!`,
              });
            } else if (res.status === 'already_credited') {
              refreshWalletSnapshot();
            }
          })
          .catch(() => undefined);
      }
    };

    checkPendingDepositsNow();

    const stopLiveSub = subscribeIncomingMessages(
      skBytesFromIdentity(identity),
      identity.pk,
      (env) => {
        setOnline(true);
        void processEnvelopes([env]);
      },
    );

    const inboxTimer = window.setInterval(() => {
      void syncInbox();
    }, 15000);

    const depositTimer = window.setInterval(() => {
      if (getPendingDeposits().length > 0) {
        checkPendingDepositsNow();
      }
    }, 5000);

    return () => {
      stopLiveSub();
      window.clearInterval(inboxTimer);
      window.clearInterval(depositTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.pk, locked, relaysVersion]);

  // Auto-lock & foreground sync via visibilitychange + Capacitor App plugin
  useEffect(() => {
    let hiddenAt = 0;

    function handleBackground() {
      if (!hiddenAt) hiddenAt = Date.now();
    }

    function handleForeground() {
      const elapsed = hiddenAt > 0 ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      const autoSec = getAutoLockSeconds();
      if (
        autoSec >= 0 &&
        elapsed >= autoSec * 1000 &&
        (identity || hasPersistedAccount()) &&
        getAppLockConfig()
      ) {
        lockVaultInMemory();
        setIdentity(null);
        setLocked(true);
        return;
      }
      if (identity && !locked) {
        void syncInbox();
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') handleBackground();
      else if (document.visibilityState === 'visible') handleForeground();
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    const capHandlePromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) handleForeground();
      else handleBackground();
    }).catch(() => null);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void capHandlePromise.then((h) => h?.remove());
    };
  }, [identity, locked, syncInbox]);

  function resetAllAppState() {
    setIdentity(null);
    setLocked(false);
    setShowFirstPinSetup(false);
    setContacts([]);
    setTransactions([]);
    setChatEntries([]);
    setPendingDeposits([]);
    setPendingPixWithdrawals([]);
    setNotifications([]);
    setPixRequests([]);
    setBalanceUnits(0);
    setTab('home');
  }

  if (!vaultReady) {
    return (
      <div className="app-shell" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
        <div className="muted">Carregando sua conta...</div>
      </div>
    );
  }

  if (locked) {
    return (
      <LockScreen
        profile={profile}
        onUnlock={async () => {
          await initAndUnlockVault();
          setIdentity(loadSavedIdentity());
          refreshWalletSnapshot();
          setLocked(false);
        }}
        onForgotReset={resetAllAppState}
      />
    );
  }

  if (!identity) {
    return (
      <Onboarding
        onComplete={(newId, newProf) => {
          setIdentity(newId);
          setProfile(newProf);
          refreshWalletSnapshot();
          void requestNotificationPermission().catch(() => undefined);
          if (!getAppLockConfig()) {
            setShowFirstPinSetup(true);
          }
        }}
      />
    );
  }

  function handleToggleHide() {
    const next = !hideBalance;
    setHideBalance(next);
    lsSet(STORAGE_KEYS.hideBalance, next);
  }

  const unreadNotifs = notifications.filter((n) => !n.read).length;
  const pendingPixCount = pixRequests.filter((r) => r.status === 'pending').length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">$</span>
          <span>MandaGrana</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="status-pill">
            <span className={`status-dot ${online ? 'online' : 'connecting'}`} />
            <span>{online ? 'Online' : 'Conectando...'}</span>
          </div>
          <button
            type="button"
            className="notif-btn"
            onClick={() => setShowNotifications(true)}
            aria-label="Notificações"
            title="Avisos e Notificações"
          >
            <Bell size={18} />
            {unreadNotifs > 0 && (
              <span className="notif-badge">{unreadNotifs > 9 ? '9+' : unreadNotifs}</span>
            )}
          </button>
        </div>
      </header>

      {swUpdateAvailable && (
        <div style={{ padding: '12px 16px 0' }}>
          <div className="update-banner">
            <span>Nova versão do MandaGrana disponível</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                const apply = (window as unknown as { __applySwUpdate?: () => void }).__applySwUpdate;
                if (apply) apply();
                else window.location.reload();
              }}
            >
              <RefreshCw size={14} />
              Atualizar
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div style={{ padding: '12px 16px 0' }}>
          <div className="alert alert-success" style={{ boxShadow: 'var(--shadow)' }}>
            <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <span style={{ fontWeight: 600 }}>{toast}</span>
          </div>
        </div>
      )}

      <main className="main-content">
        {tab === 'home' && (
          <HomeTab
            balanceUnits={balanceUnits}
            brlRate={brlRate}
            hideBalance={hideBalance}
            onToggleHideBalance={handleToggleHide}
            pendingDeposits={pendingDeposits}
            pendingPixCount={pendingPixCount}
            pendingPixWithdrawals={pendingPixWithdrawals}
            transactions={transactions}
            syncingInbox={syncingInbox}
            onSyncNow={() => void syncInbox()}
            onGoTransfer={() => setTab('transfer')}
            onOpenDeposit={() => setShowDeposit('new')}
            onOpenReceive={() => setShowReceive(true)}
            onOpenPayExternal={() => {
              setPayExternalInitialCode('');
              setShowPayExternal(true);
            }}
            onOpenQrScanner={() => setShowHomeScanner(true)}
            onCheckPendingDeposit={(dep) => setShowDeposit(dep)}
            onOpenPixRequests={() => setShowPixRequests(true)}
            onReclaimPixWithdrawal={async (item) => {
              try {
                const reclaimed = await claimDigitalMoney(item.token);
                removePendingPixWithdrawal(item.requestId);
                refreshWalletSnapshot();
                showNotice(
                  `Valor recuperado: ${formatBrl(unitsToBrl(reclaimed.units, brlRate))} voltou ao seu saldo!`,
                );
              } catch {
                removePendingPixWithdrawal(item.requestId);
                refreshWalletSnapshot();
                showNotice(
                  'Esse pedido já foi resgatado pelo trocador (Pix já enviado ou em conclusão).',
                );
              }
            }}
            onSelectTransaction={(tx) => setSelectedReceiptTx(tx)}
            onOpenGuide={() => setShowGuide(true)}
          />
        )}

        {tab === 'transfer' && (
          <TransferTab
            identity={identity}
            balanceUnits={balanceUnits}
            brlRate={brlRate}
            contacts={contacts}
            prefill={transferPrefill}
            requireAuthConfirm={requireAuthConfirm}
            onClearPrefill={() => setTransferPrefill(null)}
            onSaveContact={saveContact}
            onOpenDeposit={() => setShowDeposit('new')}
            onTransferComplete={(info) => {
              const brl = unitsToBrl(info.amountUnits, brlRate);
              const txId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
              addTransaction({
                id: txId,
                type: info.isExternal ? 'withdrawal' : 'sent',
                status: 'confirmed',
                amountUnits: info.amountUnits,
                amountBrlSnapshot: brl,
                counterpartyPk: info.recipientPk,
                counterpartyName: info.recipientName,
                memo: info.memo,
                feeUnits: info.feeUnits,
                createdAt: Math.floor(Date.now() / 1000),
              });
              if (info.recipientPk) {
                addChatEntry({
                  id: txId,
                  peerPk: info.recipientPk,
                  direction: 'out',
                  text: info.memo || '',
                  amountUnits: info.amountUnits,
                  amountBrl: brl,
                  createdAt: Math.floor(Date.now() / 1000),
                });
              }
              refreshWalletSnapshot();
            }}
          />
        )}

        {tab === 'contacts' && (
          <ContactsTab
            identity={identity}
            contacts={contacts}
            chatEntries={chatEntries}
            brlRate={brlRate}
            onSaveContact={saveContact}
            onAddChatEntry={addChatEntry}
            onSendMoneyTo={(contact) => {
              setTransferPrefill({ contact });
              setTab('transfer');
            }}
          />
        )}

        {tab === 'account' && (
          <AccountTab
            identity={identity}
            profile={profile}
            brlRate={brlRate}
            requireAuthConfirm={requireAuthConfirm}
            onUpdateProfile={(updated) => {
              setProfile(updated);
              lsSet(STORAGE_KEYS.profile, updated);
            }}
            onRelaysChanged={() => {
              setRelaysVersion((v) => v + 1);
              showNotice('Lista de servidores atualizada!');
            }}
            onOpenGuide={() => setShowGuide(true)}
            onLogout={resetAllAppState}
          />
        )}
      </main>

      <nav className="bottom-nav">
        <button
          type="button"
          className={`nav-item ${tab === 'home' ? 'active' : ''}`}
          onClick={() => setTab('home')}
        >
          <Home size={20} />
          <span>Início</span>
        </button>
        <button
          type="button"
          className={`nav-item ${tab === 'transfer' ? 'active' : ''}`}
          onClick={() => setTab('transfer')}
        >
          <Send size={20} />
          <span>Transferir</span>
        </button>
        <button
          type="button"
          className={`nav-item ${tab === 'contacts' ? 'active' : ''}`}
          onClick={() => setTab('contacts')}
        >
          <Users size={20} />
          <span>Contatos</span>
        </button>
        <button
          type="button"
          className={`nav-item ${tab === 'account' ? 'active' : ''}`}
          onClick={() => setTab('account')}
        >
          <User size={20} />
          <span>Conta</span>
        </button>
      </nav>

      {showDeposit !== null && (
        <DepositModal
          identity={identity}
          contacts={contacts}
          brlRate={brlRate}
          initialPending={showDeposit === 'new' ? null : showDeposit}
          onSaveContact={saveContact}
          onClose={() => {
            setShowDeposit(null);
            refreshWalletSnapshot();
          }}
          onDeposited={(units, brl) => {
            addTransaction({
              id: `dep-${Date.now()}`,
              type: 'deposit',
              status: 'confirmed',
              amountUnits: units,
              amountBrlSnapshot: brl,
              createdAt: Math.floor(Date.now() / 1000),
            });
            refreshWalletSnapshot();
            const brlStr = formatBrl(brl);
            void notifyAndToast({
              kind: 'deposit',
              title: 'Depósito confirmado!',
              body: `${brlStr} já está disponível no seu saldo.`,
              privateBody: 'Seu depósito foi confirmado e já está disponível.',
            });
          }}
        />
      )}

      {showReceive && (
        <ReceiveModal
          identity={identity}
          profile={profile}
          brlRate={brlRate}
          onClose={() => setShowReceive(false)}
          onClaimedRaw={(units, brl) => {
            addTransaction({
              id: `raw-${Date.now()}`,
              type: 'received',
              status: 'confirmed',
              amountUnits: units,
              amountBrlSnapshot: brl,
              counterpartyName: 'Código resgatado',
              createdAt: Math.floor(Date.now() / 1000),
            });
            refreshWalletSnapshot();
          }}
        />
      )}

      {showPayExternal && (
        <PayExternalModal
          identity={identity}
          contacts={contacts}
          balanceUnits={balanceUnits}
          brlRate={brlRate}
          initialCode={payExternalInitialCode}
          userPixKey={profile.pixKey ?? ''}
          requireAuthConfirm={requireAuthConfirm}
          onClose={() => {
            setShowPayExternal(false);
            setPayExternalInitialCode('');
          }}
          onPaid={(info) => {
            addTransaction({
              id: `pay-${Date.now()}`,
              type: 'withdrawal',
              status: 'confirmed',
              amountUnits: info.amountUnits,
              amountBrlSnapshot: unitsToBrl(info.amountUnits, brlRate),
              counterpartyName: info.targetLabel,
              feeUnits: info.feeUnits,
              txid: info.txid,
              destinationPixKey: info.destinationPixKey,
              memo: info.memo,
              createdAt: Math.floor(Date.now() / 1000),
            });
            refreshWalletSnapshot();
          }}
        />
      )}

      {showHomeScanner && (
        <QrScannerModal
          title="Ler QR Code"
          hint="Aponte para um QR de amigo, link do MandaGrana, vale-dinheiro ou código de pagamento."
          onScan={async (raw) => {
            setShowHomeScanner(false);
            const clean = raw.trim();
            if (/^cashu[ab]/i.test(clean)) {
              try {
                const res = await claimDigitalMoney(clean);
                const brl = unitsToBrl(res.units, brlRate);
                addTransaction({
                  id: `raw-${Date.now()}`,
                  type: 'received',
                  status: 'confirmed',
                  amountUnits: res.units,
                  amountBrlSnapshot: brl,
                  counterpartyName: 'QR resgatado',
                  createdAt: Math.floor(Date.now() / 1000),
                });
                refreshWalletSnapshot();
                showNotice(`Você recebeu ${formatBrl(brl)}!`);
              } catch (err) {
                showNotice(
                  err instanceof Error ? err.message : 'Código já usado ou inválido.',
                );
              }
              return;
            }
            if (isPaymentCode(clean) || isExternalHandle(clean)) {
              setPayExternalInitialCode(clean);
              setShowPayExternal(true);
              return;
            }
            if (looksLikePixCode(clean)) {
              showNotice('QR Pix detectado! Use "Pagar / Pix → Sacar para Pix" para enviar R$ para sua conta.');
              setPayExternalInitialCode('');
              setShowPayExternal(true);
              return;
            }
            const parsed = parseRecipientInput(clean);
            if (parsed.pk || parsed.externalHandle) {
              setTransferPrefill({
                recipientRaw: clean,
                amountBrl: parsed.amountBrl,
                memo: parsed.memo,
                fromLink: true,
              });
              setTab('transfer');
              return;
            }
            showNotice('QR Code lido, mas o formato não foi reconhecido.');
          }}
          onClose={() => setShowHomeScanner(false)}
        />
      )}

      {selectedReceiptTx && (
        <ReceiptModal
          tx={selectedReceiptTx}
          brlRate={brlRate}
          accountName={profile.name}
          onClose={() => setSelectedReceiptTx(null)}
        />
      )}

      {authPrompt && (
        <AuthConfirmModal
          subtitle={authPrompt.reason}
          onConfirmed={() => {
            const fn = authPrompt.resolve;
            setAuthPrompt(null);
            fn(true);
          }}
          onCancel={() => {
            const fn = authPrompt.resolve;
            setAuthPrompt(null);
            fn(false);
          }}
        />
      )}

      {showGuide && <GuideModal onClose={() => setShowGuide(false)} />}

      {showNotifications && (
        <NotificationsModal
          items={notifications}
          onMarkAllRead={() => setNotifications(markAllNotificationsRead())}
          onClearAll={() => setNotifications(clearNotificationHistory())}
          onEnableSystemNotifications={() => {
            void notifyAndToast({
              kind: 'info',
              title: 'Avisos ativos no MandaGrana!',
              body: 'Tudo certo! Você receberá alertas na hora quando cair dinheiro.',
            });
          }}
          onClose={() => {
            setNotifications(markAllNotificationsRead());
            setShowNotifications(false);
          }}
        />
      )}

      {showPixRequests && (
        <PixRequestsModal
          identity={identity}
          requests={pixRequests}
          balanceUnits={balanceUnits}
          brlRate={brlRate}
          requireAuthConfirm={requireAuthConfirm}
          onApprovedDeposit={(req, sentUnits) => {
            setPixRequests((prev) => {
              const next = prev.map((r) =>
                r.requestId === req.requestId ? { ...r, status: 'approved' as const } : r,
              );
              lsSet(STORAGE_KEYS.incomingPixRequests, next);
              return next;
            });
            const brl = unitsToBrl(sentUnits, brlRate);
            addTransaction({
              id: req.requestId,
              type: 'sent',
              status: 'confirmed',
              amountUnits: sentUnits,
              amountBrlSnapshot: brl,
              counterpartyPk: req.senderPk,
              counterpartyName: req.senderName,
              memo: `Recarga Pix (${req.txid})`,
              txid: req.txid,
              createdAt: Math.floor(Date.now() / 1000),
            });
            refreshWalletSnapshot();
            showNotice(`Saldo de ${formatBrl(brl)} enviado para ${req.senderName}!`);
          }}
          onApprovedWithdraw={(req, claimedUnits) => {
            setPixRequests((prev) => {
              const next = prev.map((r) =>
                r.requestId === req.requestId ? { ...r, status: 'approved' as const } : r,
              );
              lsSet(STORAGE_KEYS.incomingPixRequests, next);
              return next;
            });
            const brl = unitsToBrl(claimedUnits, brlRate);
            addTransaction({
              id: req.requestId,
              type: 'received',
              status: 'confirmed',
              amountUnits: claimedUnits,
              amountBrlSnapshot: brl,
              counterpartyPk: req.senderPk,
              counterpartyName: req.senderName,
              memo: `Saque Pix pago (${req.txid})`,
              txid: req.txid,
              destinationPixKey: req.pixKeyUsed,
              createdAt: Math.floor(Date.now() / 1000),
            });
            refreshWalletSnapshot();
            showNotice(`Você recebeu ${formatBrl(brl)} de ${req.senderName}!`);
          }}
          onDeclined={(req) => {
            setPixRequests((prev) => {
              const next = prev.map((r) =>
                r.requestId === req.requestId ? { ...r, status: 'declined' as const } : r,
              );
              lsSet(STORAGE_KEYS.incomingPixRequests, next);
              return next;
            });
          }}
          onClose={() => setShowPixRequests(false)}
        />
      )}

      {showFirstPinSetup && (
        <PinSetupModal
          userName={profile.name}
          isFirstTimeSetup
          onClose={() => setShowFirstPinSetup(false)}
          onSaved={() => {
            setShowFirstPinSetup(false);
            showNotice('Entrada protegida com PIN e biometria!');
          }}
        />
      )}
    </div>
  );
}
