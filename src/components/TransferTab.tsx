import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Copy,
  Search,
  Send,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../lib/currency';
import {
  parseRecipientInput,
  shortAccountCode,
  skBytesFromIdentity,
} from '../lib/identity';
import { requestPaymentCodeForHandle } from '../lib/lnurl';
import {
  fetchContactProfile,
  searchPeopleOnNetwork,
  sendEncryptedTransfer,
} from '../lib/network';
import {
  claimDigitalMoney,
  clearPendingOutboundItem,
  payExternalPaymentCode,
  prepareTransferToken,
} from '../lib/wallet';
import type { AccountIdentity, Contact } from '../types';
import { Avatar } from './Avatar';
import { QrCodeBox } from './QrCodeBox';
import { QrScannerModal } from './QrScannerModal';

interface TransferTabProps {
  identity: AccountIdentity;
  balanceUnits: number;
  brlRate: number;
  contacts: Contact[];
  prefill?: {
    recipientRaw?: string;
    contact?: Contact;
    amountBrl?: number;
    memo?: string;
    fromLink?: boolean;
  } | null;
  requireAuthConfirm: (reason: string) => Promise<boolean>;
  onClearPrefill?: () => void;
  onSaveContact: (contact: Contact) => void;
  onTransferComplete: (info: {
    amountUnits: number;
    feeUnits: number;
    recipientPk?: string;
    recipientName: string;
    memo?: string;
    isExternal?: boolean;
  }) => void;
  onOpenDeposit: () => void;
}

export function TransferTab({
  identity,
  balanceUnits,
  brlRate,
  contacts,
  prefill,
  requireAuthConfirm,
  onClearPrefill,
  onSaveContact,
  onTransferComplete,
  onOpenDeposit,
}: TransferTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState<Contact | null>(prefill?.contact ?? null);
  const [manualExternal, setManualExternal] = useState<string | null>(null);
  const [networkResults, setNetworkResults] = useState<Contact[]>([]);
  const [searching, setSearching] = useState(false);
  const [showScanner, setShowScanner] = useState(false);

  const [amountInput, setAmountInput] = useState(
    prefill?.amountBrl ? prefill.amountBrl.toFixed(2).replace('.', ',') : '',
  );
  const [memo, setMemo] = useState(prefill?.memo ?? '');
  const [openedFromLink, setOpenedFromLink] = useState(Boolean(prefill?.fromLink));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [externalQr, setExternalQr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    name: string;
    brl: number;
    memo?: string;
    instant: boolean;
  } | null>(null);

  useEffect(() => {
    if (!prefill) return;
    if (prefill.fromLink) setOpenedFromLink(true);
    if (prefill.contact) {
      setSelected(prefill.contact);
    } else if (prefill.recipientRaw) {
      void handleResolveInput(prefill.recipientRaw);
    }
    if (prefill.amountBrl) {
      setAmountInput(prefill.amountBrl.toFixed(2).replace('.', ','));
    }
    if (prefill.memo) {
      setMemo(prefill.memo);
    }
    onClearPrefill?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  async function handleResolveInput(raw: string) {
    setError('');
    const parsed = parseRecipientInput(raw);
    if (parsed.amountBrl) {
      setAmountInput(parsed.amountBrl.toFixed(2).replace('.', ','));
    }
    if (parsed.memo) {
      setMemo(parsed.memo);
    }
    if (parsed.pk) {
      setSearching(true);
      try {
        const contact = await fetchContactProfile(parsed.pk);
        setSelected(contact);
        setManualExternal(null);
      } finally {
        setSearching(false);
      }
      return;
    }
    if (parsed.externalHandle) {
      setManualExternal(parsed.externalHandle);
      setSelected(null);
      return;
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;

    const parsed = parseRecipientInput(q);
    if (parsed.pk || parsed.externalHandle) {
      await handleResolveInput(q);
      return;
    }

    setError('');
    setSearching(true);
    try {
      const found = await searchPeopleOnNetwork(q);
      setNetworkResults(found.filter((c) => c.pk !== identity.pk));
      if (found.length === 0) {
        setError('Ninguém encontrado com esse nome. Peça o Código da Conta do seu amigo.');
      }
    } catch {
      setError('Sem conexão para buscar na rede agora.');
    } finally {
      setSearching(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const brl = parseBrlInput(amountInput);
    if (brl <= 0) {
      setError('Digite o valor em reais que você quer enviar.');
      return;
    }
    const units = brlToUnits(brl, brlRate);
    setError('');

    const targetName = selected?.name || manualExternal || 'destinatário';
    const confirmed = await requireAuthConfirm(`Enviar ${formatBrl(brl)} para ${targetName}`);
    if (!confirmed) return;

    setSending(true);

    try {
      if (selected) {
        if (selected.pk === identity.pk) {
          throw new Error('Você não pode transferir para você mesmo.');
        }

        // Case A: User has app balance -> Instant encrypted transfer via Nostr!
        if (balanceUnits >= units) {
          const prepared = await prepareTransferToken(
            units,
            { recipientPk: selected.pk, recipientName: selected.name },
            memo.trim() || undefined,
          );
          try {
            await sendEncryptedTransfer(skBytesFromIdentity(identity), selected.pk, {
              type: 'mandagrana.transfer.v1',
              transferId: crypto.randomUUID(),
              amountUnits: prepared.units,
              brlHint: brl,
              memo: memo.trim() || undefined,
              token: prepared.token,
            });
            clearPendingOutboundItem(prepared.pendingId);
          } catch (sendErr) {
            // Rollback digital money back into sender's wallet if network fails!
            try {
              await claimDigitalMoney(prepared.token);
              clearPendingOutboundItem(prepared.pendingId);
            } catch {
              // Keep pendingOutboundItem so App startup can recover it once back online
            }
            throw sendErr;
          }

          onSaveContact(selected);
          onTransferComplete({
            amountUnits: prepared.units,
            feeUnits: 0,
            recipientPk: selected.pk,
            recipientName: selected.name,
            memo: memo.trim() || undefined,
          });
          setReceipt({
            name: selected.name,
            brl: unitsToBrl(prepared.units, brlRate),
            memo: memo.trim() || undefined,
            instant: true,
          });
          return;
        }

        // Case B: User has insufficient balance, check if recipient has external handle to generate QR
        if (selected.externalHandle) {
          const code = await requestPaymentCodeForHandle(
            selected.externalHandle,
            units,
            memo.trim() || undefined,
          );
          setExternalQr(code);
          return;
        }

        throw new Error(
          `Saldo insuficiente (${formatBrl(unitsToBrl(balanceUnits, brlRate))}). Faça um depósito antes de transferir.`,
        );
      }

      if (manualExternal) {
        const code = await requestPaymentCodeForHandle(
          manualExternal,
          units,
          memo.trim() || undefined,
        );
        if (balanceUnits >= units + 5) {
          const paid = await payExternalPaymentCode(code, units);
          onTransferComplete({
            amountUnits: paid.amountUnits,
            feeUnits: paid.feeUnits,
            recipientName: manualExternal,
            memo: memo.trim() || undefined,
            isExternal: true,
          });
          setReceipt({
            name: manualExternal,
            brl: unitsToBrl(paid.amountUnits, brlRate),
            memo: memo.trim() || undefined,
            instant: true,
          });
        } else {
          setExternalQr(code);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar transferência.');
    } finally {
      setSending(false);
    }
  }

  function resetAll() {
    setReceipt(null);
    setExternalQr(null);
    setSelected(null);
    setManualExternal(null);
    setAmountInput('');
    setMemo('');
    setOpenedFromLink(false);
    setError('');
  }

  if (receipt) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '26px 18px' }}>
        <CheckCircle2 size={58} color="#00a86b" style={{ margin: '0 auto 12px' }} />
        <h2 style={{ margin: '0 0 6px', fontSize: '1.3rem' }}>Transferência enviada!</h2>
        <div style={{ fontSize: '2rem', fontWeight: 800, color: '#065f46', margin: '8px 0' }}>
          {formatBrl(receipt.brl)}
        </div>
        <p className="muted" style={{ margin: '0 0 18px' }}>
          Para <strong>{receipt.name}</strong>
          {receipt.memo ? ` • "${receipt.memo}"` : ''}
          <br />
          Taxa: <strong>R$ 0,00</strong>
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary btn-full"
            onClick={() => {
              const txt = `Comprovante MandaGrana\nValor: ${formatBrl(receipt.brl)}\nPara: ${receipt.name}${receipt.memo ? `\nObs: ${receipt.memo}` : ''}\nStatus: Enviado na hora`;
              navigator.clipboard.writeText(txt);
            }}
          >
            <Copy size={17} />
            Copiar comprovante
          </button>
          <button type="button" className="btn btn-primary btn-full" onClick={resetAll}>
            Fazer outra transferência
          </button>
        </div>
      </div>
    );
  }

  if (externalQr) {
    return (
      <div className="card">
        <div className="section-title">
          <span>Pague com sua carteira externa</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setExternalQr(null)}>
            Voltar
          </button>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Como seu saldo no app ainda não cobre esse valor, geramos este QR Code para você pagar direto usando um app parceiro.
        </p>
        <div className="qr-wrap">
          <QrCodeBox value={externalQr} size={210} />
        </div>
        <button
          type="button"
          className="btn btn-primary btn-full"
          onClick={() => navigator.clipboard.writeText(externalQr)}
        >
          <Copy size={17} />
          Copiar código Copia e Cola
        </button>
      </div>
    );
  }

  if (!selected && !manualExternal) {
    return (
      <>
        <div className="card">
          <div className="section-title">Para quem você quer mandar?</div>
          <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              placeholder="Nome, Código da Conta, link ou apelido@app"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowScanner(true)}
              title="Ler QR Code"
              aria-label="Ler QR Code"
            >
              <Camera size={18} />
            </button>
            <button type="submit" className="btn btn-primary" disabled={searching}>
              <Search size={18} />
            </button>
          </form>

          {showScanner && (
            <QrScannerModal
              title="Ler QR do destinatário"
              onScan={(val) => {
                setShowScanner(false);
                setSearchQuery(val);
                void handleResolveInput(val);
              }}
              onClose={() => setShowScanner(false)}
            />
          )}

          {error && (
            <div className="alert alert-warning" style={{ marginTop: 12 }}>
              <span>{error}</span>
            </div>
          )}

          {networkResults.length > 0 && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="muted" style={{ fontWeight: 600 }}>
                Pessoas encontradas:
              </div>
              {networkResults.map((c) => (
                <button
                  key={c.pk}
                  type="button"
                  className="contact-row"
                  onClick={() => setSelected(c)}
                  style={{ width: '100%', textAlign: 'left' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <Avatar name={c.name} picture={c.picture} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{c.name}</div>
                      <div className="muted" style={{ fontSize: '0.78rem' }}>
                        {c.externalHandle || shortAccountCode(c.accountCode)}
                      </div>
                    </div>
                  </div>
                  <span style={{ color: 'var(--primary-dark)', fontWeight: 700, fontSize: '0.84rem' }}>
                    Selecionar
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="section-title">
            <span>Seus contatos salvos</span>
            <span className="muted" style={{ fontWeight: 500, fontSize: '0.8rem' }}>
              {contacts.length}
            </span>
          </div>

          {contacts.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '14px 8px' }}>
              <UserPlus size={28} color="#9ca3af" style={{ margin: '0 auto 8px' }} />
              <p className="muted" style={{ margin: 0 }}>
                Busque um amigo acima ou cole o Código da Conta dele para fazer sua primeira transferência.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {contacts.map((c) => (
                <button
                  key={c.pk}
                  type="button"
                  className="contact-row"
                  onClick={() => setSelected(c)}
                  style={{ width: '100%', textAlign: 'left' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <Avatar name={c.name} picture={c.picture} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{c.name}</div>
                      <div className="muted" style={{ fontSize: '0.78rem' }}>
                        {shortAccountCode(c.accountCode)}
                      </div>
                    </div>
                  </div>
                  <Send size={16} color="#00a86b" />
                </button>
              ))}
            </div>
          )}
        </div>
      </>
    );
  }

  const targetName = selected ? selected.name : manualExternal || '';
  const balanceBrl = unitsToBrl(balanceUnits, brlRate);

  return (
    <div className="card">
      <div className="section-title">
        <span>Quanto você quer enviar?</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={resetAll}>
          Trocar pessoa
        </button>
      </div>

      {openedFromLink && (
        <div className="alert alert-warning" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Estes dados foram preenchidos por um link externo. Confira o nome da pessoa e o valor antes de confirmar.
          </span>
        </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: 12,
          borderRadius: 14,
          background: 'var(--surface-muted)',
          marginBottom: 14,
        }}
      >
        {selected ? (
          <Avatar name={selected.name} picture={selected.picture} />
        ) : (
          <div className="action-icon">
            <Wallet size={18} />
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>{targetName}</div>
          <div className="muted" style={{ fontSize: '0.78rem' }}>
            {selected ? shortAccountCode(selected.accountCode) : 'Endereço de recebimento externo'}
          </div>
        </div>
      </div>

      <form onSubmit={handleSend}>
        <div className="field">
          <label htmlFor="tx-val">Valor em Reais (R$)</label>
          <input
            id="tx-val"
            className="input input-big"
            inputMode="decimal"
            placeholder="0,00"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            autoFocus
          />
          <div className="muted" style={{ textAlign: 'center', fontSize: '0.8rem' }}>
            Seu saldo disponível: <strong>{formatBrl(balanceBrl)}</strong>
          </div>
        </div>

        <div className="chips" style={{ justifyContent: 'center' }}>
          {['2,00', '5,00', '10,00', '20,00', '50,00'].map((preset) => (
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

        <div className="field">
          <label htmlFor="tx-memo">Mensagem ou motivo (opcional)</label>
          <input
            id="tx-memo"
            className="input"
            placeholder="Ex: Valeu pela força!"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>
            <div>
              <div>{error}</div>
              {balanceUnits === 0 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ marginTop: 8 }}
                  onClick={onOpenDeposit}
                >
                  Depositar saldo agora
                </button>
              )}
            </div>
          </div>
        )}

        <button type="submit" className="btn btn-primary btn-full" disabled={sending}>
          <Send size={18} />
          {sending ? 'Enviando dinheiro...' : 'Confirmar e Enviar Agora'}
        </button>
      </form>
    </div>
  );
}
