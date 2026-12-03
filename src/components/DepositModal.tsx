import { useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Copy,
  Landmark,
  Loader2,
  Search,
  Send,
  Wallet,
  X,
} from 'lucide-react';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../lib/currency';
import {
  parseRecipientInput,
  shortAccountCode,
  skBytesFromIdentity,
} from '../lib/identity';
import {
  fetchContactProfile,
  searchPixExchangers,
  sendPixDepositRequest,
} from '../lib/network';
import {
  generatePixPayload,
  generatePixTxid,
  normalizePixKey,
  requestPixBridgeDeposit,
} from '../lib/pix';
import { lsGet, STORAGE_KEYS } from '../lib/storage';
import { checkAndCreditDeposit, createDepositOrder } from '../lib/wallet';
import type { AccountIdentity, Contact, PendingDeposit } from '../types';
import { Avatar } from './Avatar';
import { QrCodeBox } from './QrCodeBox';
import { QrScannerModal } from './QrScannerModal';

interface DepositModalProps {
  identity: AccountIdentity;
  contacts: Contact[];
  brlRate: number;
  initialPending?: PendingDeposit | null;
  onSaveContact: (contact: Contact) => void;
  onClose: () => void;
  onDeposited: (amountUnits: number, amountBrl: number) => void;
}

export function DepositModal({
  identity,
  contacts,
  brlRate,
  initialPending = null,
  onSaveContact,
  onClose,
  onDeposited,
}: DepositModalProps) {
  const savedBridgeUrl = lsGet<string>(STORAGE_KEYS.pixBridgeUrl, '').trim();

  const [method, setMethod] = useState<'pix' | 'partner'>(initialPending ? 'partner' : 'pix');
  const [amountInput, setAmountInput] = useState('20,00');

  // Partner / Bridge pending order state
  const [pending, setPending] = useState<PendingDeposit | null>(initialPending);
  const [bridgePixCode, setBridgePixCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [doneBrl, setDoneBrl] = useState<number | null>(null);
  const [error, setError] = useState('');

  // Pix P2P state
  const [peerQuery, setPeerQuery] = useState('');
  const [pixPeers, setPixPeers] = useState<Contact[]>(() =>
    contacts.filter((c) => c.pixKey && c.pk !== identity.pk),
  );
  const [searchingPeers, setSearchingPeers] = useState(false);
  const [selectedPeer, setSelectedPeer] = useState<Contact | null>(null);
  const [manualAccountInput, setManualAccountInput] = useState('');
  const [manualPixKeyInput, setManualPixKeyInput] = useState('');
  const [showManualPeer, setShowManualPeer] = useState(false);
  const [showScanner, setShowScanner] = useState(false);

  const [p2pOrder, setP2pOrder] = useState<{
    peer: Contact;
    pixKeyUsed: string;
    pixCode: string;
    txid: string;
    amountBrl: number;
    amountUnits: number;
    requestId: string;
  } | null>(null);
  const [notifyingPeer, setNotifyingPeer] = useState(false);
  const [notifiedPeer, setNotifiedPeer] = useState(false);

  async function handleGeneratePartnerOrBridge(e: React.FormEvent, useBridge: boolean) {
    e.preventDefault();
    const brl = parseBrlInput(amountInput);
    if (brl <= 0) {
      setError('Digite um valor em reais maior que zero.');
      return;
    }
    const units = brlToUnits(brl, brlRate);
    setError('');
    setLoading(true);
    try {
      const order = await createDepositOrder(units, brl, 'Depósito MandaGrana');
      if (useBridge && savedBridgeUrl) {
        const bridge = await requestPixBridgeDeposit(savedBridgeUrl, {
          amountBrl: brl,
          amountUnits: units,
          paymentCode: order.paymentCode,
        });
        setBridgePixCode(bridge.pixCode);
      } else {
        setBridgePixCode(null);
      }
      setPending(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar cobrança de depósito.');
    } finally {
      setLoading(false);
    }
  }

  async function handleFindPixExchangers() {
    setError('');
    setSearchingPeers(true);
    try {
      const found = await searchPixExchangers(
        peerQuery,
        contacts.filter((c) => c.pk !== identity.pk),
      );
      const filtered = found.filter((c) => c.pk !== identity.pk && c.pixKey);
      const mergedMap = new Map<string, Contact>();
      for (const c of filtered) mergedMap.set(c.pk, c);
      if (!peerQuery.trim()) {
        for (const c of pixPeers) {
          if (!mergedMap.has(c.pk)) mergedMap.set(c.pk, c);
        }
      }
      setPixPeers([...mergedMap.values()]);
      if (mergedMap.size === 0) {
        setShowManualPeer(true);
        setError('Nenhum trocador encontrado na rede agora. Você pode informar o código e a Chave Pix de um amigo abaixo.');
      }
    } catch {
      setError('Sem conexão para buscar na rede agora.');
    } finally {
      setSearchingPeers(false);
    }
  }

  async function handleAddManualPeer(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const parsed = parseRecipientInput(manualAccountInput);
    if (!parsed.pk) {
      setError('Cole um Código da Conta válido do amigo que vai receber o Pix.');
      return;
    }
    if (parsed.pk === identity.pk) {
      setError('Escolha a conta de outra pessoa para fazer a troca.');
      return;
    }
    let cleanPix: string;
    try {
      cleanPix = normalizePixKey(manualPixKeyInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chave Pix inválida.');
      return;
    }

    setSearchingPeers(true);
    try {
      const prof = await fetchContactProfile(parsed.pk);
      const updated: Contact = { ...prof, pixKey: cleanPix };
      onSaveContact(updated);
      setPixPeers((prev) => [updated, ...prev.filter((c) => c.pk !== updated.pk)]);
      setSelectedPeer(updated);
      setShowManualPeer(false);
      setManualAccountInput('');
      setManualPixKeyInput('');
    } catch {
      setError('Não foi possível carregar os dados desse amigo agora.');
    } finally {
      setSearchingPeers(false);
    }
  }

  function handleGenerateP2pPix(e: React.FormEvent) {
    e.preventDefault();
    const brl = parseBrlInput(amountInput);
    if (brl <= 0) {
      setError('Digite um valor em reais maior que zero.');
      return;
    }
    if (!selectedPeer || !selectedPeer.pixKey) {
      setError('Escolha um contato com Chave Pix cadastrada.');
      return;
    }
    setError('');
    try {
      const txid = generatePixTxid();
      const pixCode = generatePixPayload({
        pixKey: selectedPeer.pixKey,
        merchantName: selectedPeer.name,
        amountBrl: brl,
        txid,
      });
      setP2pOrder({
        peer: selectedPeer,
        pixKeyUsed: selectedPeer.pixKey,
        pixCode,
        txid,
        amountBrl: brl,
        amountUnits: brlToUnits(brl, brlRate),
        requestId: crypto.randomUUID(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar o código Pix.');
    }
  }

  async function handleNotifyPeerPaid() {
    if (!p2pOrder) return;
    setError('');
    setNotifyingPeer(true);
    try {
      await sendPixDepositRequest(skBytesFromIdentity(identity), p2pOrder.peer.pk, {
        type: 'mandagrana.pix_deposit.v1',
        requestId: p2pOrder.requestId,
        txid: p2pOrder.txid,
        amountBrl: p2pOrder.amountBrl,
        amountUnits: p2pOrder.amountUnits,
        pixKeyUsed: p2pOrder.pixKeyUsed,
      });
      setNotifiedPeer(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao enviar aviso para seu amigo.');
    } finally {
      setNotifyingPeer(false);
    }
  }

  async function verifyPayment(silent = false) {
    if (!pending) return;
    if (!silent) setChecking(true);
    try {
      const res = await checkAndCreditDeposit(pending);
      if (res.status === 'paid') {
        const creditedBrl = unitsToBrl(res.unitsCredited, brlRate);
        setDoneBrl(creditedBrl);
        onDeposited(res.unitsCredited, creditedBrl);
      } else if (res.status === 'already_credited') {
        setDoneBrl(pending.amountBrl);
      } else if (!silent) {
        setError('Ainda não identificamos o pagamento. Se acabou de pagar, aguarde alguns segundos.');
      }
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Erro ao verificar pagamento.');
      }
    } finally {
      if (!silent) setChecking(false);
    }
  }

  useEffect(() => {
    if (!pending || doneBrl !== null) return;
    const timer = window.setInterval(() => {
      void verifyPayment(true);
    }, 3500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.quoteId, doneBrl]);

  function copyText(txt: string) {
    navigator.clipboard.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const displayedQrCode = bridgePixCode || pending?.paymentCode || '';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Depositar na conta</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        {doneBrl !== null ? (
          <div style={{ textAlign: 'center', padding: '16px 4px' }}>
            <CheckCircle2 size={54} color="#00a86b" style={{ margin: '0 auto 12px' }} />
            <h3 style={{ margin: '0 0 6px', fontSize: '1.25rem' }}>Depósito confirmado!</h3>
            <p className="muted" style={{ margin: '0 0 18px' }}>
              <strong>{formatBrl(doneBrl)}</strong> já foi adicionado ao seu saldo do app.
            </p>
            <button type="button" className="btn btn-primary btn-full" onClick={onClose}>
              Voltar para o início
            </button>
          </div>
        ) : notifiedPeer && p2pOrder ? (
          <div style={{ textAlign: 'center', padding: '16px 4px' }}>
            <CheckCircle2 size={54} color="#00a86b" style={{ margin: '0 auto 12px' }} />
            <h3 style={{ margin: '0 0 6px', fontSize: '1.2rem' }}>Aviso enviado!</h3>
            <p className="muted" style={{ margin: '0 0 18px' }}>
              Avisamos <strong>{p2pOrder.peer.name}</strong> sobre seu Pix de{' '}
              <strong>{formatBrl(p2pOrder.amountBrl)}</strong> (código <strong>{p2pOrder.txid}</strong>).
              Assim que ele confirmar no banco, o saldo cai aqui automaticamente com notificação!
            </p>
            <button type="button" className="btn btn-primary btn-full" onClick={onClose}>
              Fechar e aguardar
            </button>
          </div>
        ) : p2pOrder ? (
          <div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.84rem', color: '#6b7280' }}>
                Pix para <strong>{p2pOrder.peer.name}</strong>
              </div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800 }}>
                {formatBrl(p2pOrder.amountBrl)}
              </div>
              <div className="muted" style={{ fontSize: '0.78rem' }}>
                Identificador: <strong>{p2pOrder.txid}</strong>
              </div>
            </div>

            <div className="qr-wrap">
              <QrCodeBox value={p2pOrder.pixCode} size={205} />
              <div className="muted" style={{ fontSize: '0.8rem', textAlign: 'center' }}>
                Abra o app do seu banco (Nubank, Caixa, Itaú, Inter...), pague este Pix e depois toque em <strong>Já fiz o Pix</strong> abaixo.
              </div>
            </div>

            <div className="code-box" style={{ marginBottom: 10 }}>
              {p2pOrder.pixCode.slice(0, 68)}...
            </div>

            {error && (
              <div className="alert alert-error" style={{ marginBottom: 10 }}>
                <span>{error}</span>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-full"
                onClick={() => copyText(p2pOrder.pixCode)}
              >
                <Copy size={17} />
                {copied ? 'Pix Copia e Cola copiado!' : 'Copiar Pix Copia e Cola'}
              </button>

              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => void handleNotifyPeerPaid()}
                disabled={notifyingPeer}
              >
                <Send size={17} />
                {notifyingPeer ? 'Avisando amigo...' : 'Já fiz o Pix, avisar amigo'}
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm btn-full"
                onClick={() => setP2pOrder(null)}
              >
                Voltar
              </button>
            </div>
          </div>
        ) : pending ? (
          <div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.86rem', color: '#6b7280' }}>
                {bridgePixCode ? 'Pague este Pix no app do seu banco' : 'Valor a depositar'}
              </div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800 }}>
                {formatBrl(pending.amountBrl)}
              </div>
            </div>

            <div className="qr-wrap">
              <QrCodeBox value={displayedQrCode} size={210} />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.82rem',
                  color: '#059669',
                  fontWeight: 600,
                }}
              >
                <Loader2 size={14} className="spin" />
                Aguardando você pagar... (atualiza sozinho)
              </div>
            </div>

            <div className="code-box" style={{ marginBottom: 10 }}>
              {displayedQrCode.slice(0, 68)}...
            </div>

            {error && (
              <div className="alert alert-warning" style={{ marginBottom: 10 }}>
                <span>{error}</span>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-full"
                onClick={() => copyText(displayedQrCode)}
              >
                <Copy size={17} />
                {copied ? 'Código copiado!' : bridgePixCode ? 'Copiar Pix Copia e Cola' : 'Copiar código Copia e Cola'}
              </button>

              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => void verifyPayment(false)}
                disabled={checking}
              >
                {checking ? 'Conferindo...' : 'Já paguei, confirmar agora'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="tabs-pill">
              <button
                type="button"
                className={`tab-pill-btn ${method === 'pix' ? 'active' : ''}`}
                onClick={() => {
                  setMethod('pix');
                  setError('');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Landmark size={15} />
                  Via Pix
                </span>
              </button>
              <button
                type="button"
                className={`tab-pill-btn ${method === 'partner' ? 'active' : ''}`}
                onClick={() => {
                  setMethod('partner');
                  setError('');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Wallet size={15} />
                  App Parceiro
                </span>
              </button>
            </div>

            <div className="field">
              <label htmlFor="dep-val">Valor do depósito (R$)</label>
              <input
                id="dep-val"
                className="input input-big"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="20,00"
              />
            </div>

            <div className="chips">
              {['5,00', '10,00', '20,00', '50,00', '100,00'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="chip"
                  onClick={() => setAmountInput(preset)}
                >
                  R$ {preset}
                </button>
              ))}
            </div>

            {method === 'pix' ? (
              savedBridgeUrl ? (
                <form onSubmit={(e) => void handleGeneratePartnerOrBridge(e, true)}>
                  <div className="alert alert-success" style={{ marginBottom: 12 }}>
                    <span>
                      Ponte Pix automática configurada! Gere o QR Code Pix abaixo e o saldo cai sozinho após o pagamento no seu banco.
                    </span>
                  </div>
                  {error && (
                    <div className="alert alert-error" style={{ marginBottom: 12 }}>
                      <span>{error}</span>
                    </div>
                  )}
                  <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
                    {loading ? 'Gerando Pix...' : 'Gerar QR Code Pix'}
                  </button>
                </form>
              ) : (
                <div>
                  <p className="muted" style={{ marginTop: 0 }}>
                    Escolha um amigo ou trocador que aceita <strong>Pix</strong>. Você faz o Pix no app do seu banco e ele libera o saldo aqui para você.
                  </p>

                  <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <input
                      className="input"
                      placeholder="Buscar trocador por nome ou chave..."
                      value={peerQuery}
                      onChange={(e) => setPeerQuery(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleFindPixExchangers()}
                      disabled={searchingPeers}
                    >
                      <Search size={15} />
                      {searchingPeers ? 'Buscando...' : 'Buscar'}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm btn-full"
                    style={{ marginBottom: 10 }}
                    onClick={() => setShowManualPeer((v) => !v)}
                  >
                    Informar amigo manualmente
                  </button>

                  {showManualPeer && (
                    <form
                      onSubmit={handleAddManualPeer}
                      style={{
                        padding: 12,
                        borderRadius: 14,
                        background: 'var(--surface-muted)',
                        border: '1px solid var(--border)',
                        marginBottom: 12,
                      }}
                    >
                      <div className="field" style={{ marginBottom: 8 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginBottom: 6,
                          }}
                        >
                          <label htmlFor="pix-acc" style={{ marginBottom: 0 }}>
                            Código da Conta do amigo
                          </label>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setShowScanner(true)}
                          >
                            <Camera size={14} />
                            Ler QR
                          </button>
                        </div>
                        <input
                          id="pix-acc"
                          className="input"
                          placeholder="Cole o Código da Conta (ou link)"
                          value={manualAccountInput}
                          onChange={(e) => setManualAccountInput(e.target.value)}
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 10 }}>
                        <label htmlFor="pix-key-man">Chave Pix desse amigo</label>
                        <input
                          id="pix-key-man"
                          className="input"
                          placeholder="CPF, e-mail, +55 celular ou aleatória"
                          value={manualPixKeyInput}
                          onChange={(e) => setManualPixKeyInput(e.target.value)}
                        />
                      </div>
                      <button type="submit" className="btn btn-primary btn-sm btn-full" disabled={searchingPeers}>
                        Usar este amigo
                      </button>
                    </form>
                  )}

                  {pixPeers.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                      {pixPeers.map((peer) => {
                        const isSel = selectedPeer?.pk === peer.pk;
                        return (
                          <button
                            key={peer.pk}
                            type="button"
                            className="contact-row"
                            onClick={() => setSelectedPeer(peer)}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              borderColor: isSel ? 'var(--primary)' : undefined,
                              background: isSel ? 'var(--primary-soft)' : undefined,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                              <Avatar name={peer.name} picture={peer.picture} size={36} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{peer.name}</div>
                                <div className="muted" style={{ fontSize: '0.76rem' }}>
                                  Pix: {peer.pixKey} • {shortAccountCode(peer.accountCode)}
                                </div>
                              </div>
                            </div>
                            <span style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--primary-dark)' }}>
                              {isSel ? 'Escolhido' : 'Escolher'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {error && (
                    <div className="alert alert-error" style={{ marginBottom: 12 }}>
                      <span>{error}</span>
                    </div>
                  )}

                  <form onSubmit={handleGenerateP2pPix}>
                    <button
                      type="submit"
                      className="btn btn-primary btn-full"
                      disabled={!selectedPeer}
                    >
                      Gerar QR Code Pix
                    </button>
                  </form>
                </div>
              )
            ) : (
              <form onSubmit={(e) => void handleGeneratePartnerOrBridge(e, false)}>
                <p className="muted" style={{ marginTop: 0 }}>
                  Pague o QR Code usando um aplicativo parceiro (como Wallet of Satoshi, Bipa, Blink ou Alby) e o saldo cai na hora.
                </p>

                {error && (
                  <div className="alert alert-error" style={{ marginBottom: 14 }}>
                    <span>{error}</span>
                  </div>
                )}

                <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
                  {loading ? 'Gerando QR Code...' : 'Gerar QR Code de depósito'}
                </button>
              </form>
            )}
          </>
        )}

        {showScanner && (
          <QrScannerModal
            title="Ler QR da conta do amigo"
            onScan={(val) => {
              setShowScanner(false);
              setManualAccountInput(val);
            }}
            onClose={() => setShowScanner(false)}
          />
        )}
      </div>
    </div>
  );
}
