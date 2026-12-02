import { useCallback, useEffect, useRef, useState } from 'react';
import { Home, Send, User, Users, CheckCircle2 } from 'lucide-react';
import { AccountTab } from './components/AccountTab';
import { ContactsTab } from './components/ContactsTab';
import { DepositModal } from './components/DepositModal';
import { GuideModal } from './components/GuideModal';
import { HomeTab } from './components/HomeTab';
import { LockScreen } from './components/LockScreen';
import { Onboarding } from './components/Onboarding';
import { PayExternalModal } from './components/PayExternalModal';
import { PinSetupModal } from './components/PinSetupModal';
import { ReceiveModal } from './components/ReceiveModal';
import { TransferTab } from './components/TransferTab';
import { getAppLockConfig } from './lib/appLock';
import { formatBrl, getCachedBrlRate, refreshBrlRate, unitsToBrl } from './lib/currency';
import { loadSavedIdentity, skBytesFromIdentity } from './lib/identity';
import {
  checkNetworkHealth,
  fetchIncomingMessages,
  fetchProfilesBatch,
} from './lib/network';
import { lsGet, lsSet, STORAGE_KEYS } from './lib/storage';
import {
  checkAndCreditDeposit,
  claimDigitalMoney,
  getPendingDeposits,
  getTotalBalanceUnits,
  recoverPendingOutboundTransfers,
} from './lib/wallet';
import type {
  AccountIdentity,
  ChatEntry,
  Contact,
  PendingDeposit,
  TransactionRecord,
  UserProfile,
} from './types';

type Tab = 'home' | 'transfer' | 'contacts' | 'account';

export default function App() {
  const [identity, setIdentity] = useState<AccountIdentity | null>(() => loadSavedIdentity());
  const [locked, setLocked] = useState<boolean>(() => Boolean(getAppLockConfig()));
  const [showFirstPinSetup, setShowFirstPinSetup] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(() =>
    lsGet<UserProfile>(STORAGE_KEYS.profile, { name: 'Minha Conta' }),
  );
  const [tab, setTab] = useState<Tab>('home');
  const [online, setOnline] = useState<boolean>(false);
  const [brlRate, setBrlRate] = useState<number>(() => getCachedBrlRate());
  const [balanceUnits, setBalanceUnits] = useState<number>(() => getTotalBalanceUnits());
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
  const [chatEntries, setChatEntries] = useState<ChatEntry[]>(() =>
    lsGet<ChatEntry[]>(STORAGE_KEYS.chatEntries, []),
  );

  const [syncingInbox, setSyncingInbox] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [showDeposit, setShowDeposit] = useState<PendingDeposit | null | 'new'>(null);
  const [showReceive, setShowReceive] = useState(false);
  const [showPayExternal, setShowPayExternal] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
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

  const syncInbox = useCallback(async () => {
    if (!identity || syncingRef.current) return;
    syncingRef.current = true;
    setSyncingInbox(true);

    try {
      const processed = new Set(lsGet<string[]>(STORAGE_KEYS.processedIds, []));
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

      const newEnvelopes = envelopes.filter((e) => !processed.has(e.id));
      if (newEnvelopes.length > 0) {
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
              showNotice(`Você recebeu ${formatBrl(brl)} de ${senderName}!`);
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
          } else if (env.plainText) {
            addChatEntry({
              id: env.id,
              peerPk: env.senderPk,
              direction: 'in',
              text: env.plainText,
              createdAt: env.createdAt,
            });
          }

          processed.add(env.id);
        }

        lsSet(STORAGE_KEYS.processedIds, [...processed].slice(-5000));
        refreshWalletSnapshot();
      }
    } catch {
      // ignore transient network failures
    } finally {
      syncingRef.current = false;
      setSyncingInbox(false);
    }
  }, [identity, brlRate, saveContact, addTransaction, addChatEntry, showNotice, refreshWalletSnapshot]);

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

  // Initial rate + health + pending deposits + outbound recovery + inbox polling
  useEffect(() => {
    void refreshBrlRate().then(setBrlRate);
    void checkNetworkHealth().then(setOnline);
  }, []);

  useEffect(() => {
    if (!identity) return;
    void syncInbox();

    void recoverPendingOutboundTransfers().then((recovered) => {
      if (recovered > 0) {
        refreshWalletSnapshot();
        showNotice(`Transferência interrompida recuperada: ${formatBrl(unitsToBrl(recovered, brlRate))} voltou ao seu saldo.`);
      }
    });

    // Check any pending deposits in background
    const pending = getPendingDeposits();
    for (const dep of pending) {
      void checkAndCreditDeposit(dep).then((res) => {
        if (res.status === 'paid') {
          const brl = unitsToBrl(res.unitsCredited, brlRate);
          addTransaction({
            id: `dep-${dep.quoteId}`,
            type: 'deposit',
            status: 'confirmed',
            amountUnits: res.unitsCredited,
            amountBrlSnapshot: brl,
            createdAt: Math.floor(Date.now() / 1000),
          });
          refreshWalletSnapshot();
          showNotice(`Depósito de ${formatBrl(brl)} confirmado!`);
        } else if (res.status === 'already_credited') {
          refreshWalletSnapshot();
        }
      }).catch(() => undefined);
    }

    const interval = window.setInterval(() => {
      void syncInbox();
    }, 15000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.pk]);

  // Auto-lock when app stays in background for > 45s (if PIN/biometry lock is enabled)
  useEffect(() => {
    let hiddenAt = 0;
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
      } else if (document.visibilityState === 'visible' && hiddenAt > 0) {
        const elapsed = Date.now() - hiddenAt;
        hiddenAt = 0;
        if (elapsed > 45_000 && identity && getAppLockConfig()) {
          setLocked(true);
        }
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [identity]);

  function resetAllAppState() {
    setIdentity(null);
    setLocked(false);
    setShowFirstPinSetup(false);
    setContacts([]);
    setTransactions([]);
    setChatEntries([]);
    setPendingDeposits([]);
    setBalanceUnits(0);
    setTab('home');
  }

  if (!identity) {
    return (
      <Onboarding
        onComplete={(newId, newProf) => {
          setIdentity(newId);
          setProfile(newProf);
          refreshWalletSnapshot();
          if (!getAppLockConfig()) {
            setShowFirstPinSetup(true);
          }
        }}
      />
    );
  }

  if (locked) {
    return (
      <LockScreen
        profile={profile}
        onUnlock={() => setLocked(false)}
        onForgotReset={resetAllAppState}
      />
    );
  }

  function handleToggleHide() {
    const next = !hideBalance;
    setHideBalance(next);
    lsSet(STORAGE_KEYS.hideBalance, next);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">$</span>
          <span>MandaGrana</span>
        </div>
        <div className="status-pill">
          <span className={`status-dot ${online ? 'online' : 'connecting'}`} />
          <span>{online ? 'Online' : 'Conectando...'}</span>
        </div>
      </header>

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
            transactions={transactions}
            syncingInbox={syncingInbox}
            onSyncNow={() => void syncInbox()}
            onGoTransfer={() => setTab('transfer')}
            onOpenDeposit={() => setShowDeposit('new')}
            onOpenReceive={() => setShowReceive(true)}
            onOpenPayExternal={() => setShowPayExternal(true)}
            onCheckPendingDeposit={(dep) => setShowDeposit(dep)}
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
            onUpdateProfile={(updated) => {
              setProfile(updated);
              lsSet(STORAGE_KEYS.profile, updated);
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
          brlRate={brlRate}
          initialPending={showDeposit === 'new' ? null : showDeposit}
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
          balanceUnits={balanceUnits}
          brlRate={brlRate}
          onClose={() => setShowPayExternal(false)}
          onPaid={(amountUnits, feeUnits, targetLabel) => {
            addTransaction({
              id: `pay-${Date.now()}`,
              type: 'withdrawal',
              status: 'confirmed',
              amountUnits,
              amountBrlSnapshot: unitsToBrl(amountUnits, brlRate),
              counterpartyName: targetLabel,
              feeUnits,
              createdAt: Math.floor(Date.now() / 1000),
            });
            refreshWalletSnapshot();
          }}
        />
      )}

      {showGuide && <GuideModal onClose={() => setShowGuide(false)} />}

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
