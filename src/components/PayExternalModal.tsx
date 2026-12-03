import { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Landmark,
  Loader2,
  ScanLine,
  Search,
  Send,
  X,
} from 'lucide-react';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../lib/currency';
import { shortAccountCode, skBytesFromIdentity } from '../lib/identity';
import {
  decodePaymentCodeUnits,
  isExternalHandle,
  isPaymentCode,
  requestPaymentCodeForHandle,
} from '../lib/lnurl';
import { searchPixExchangers, sendPixWithdrawRequest } from '../lib/network';
import {
  generatePixTxid,
  looksLikePixCode,
  normalizePixKey,
  requestPixBridgeWithdraw,
} from '../lib/pix';
import { lsGet, STORAGE_KEYS } from '../lib/storage';
import {
  claimDigitalMoney,
  clearPendingOutboundItem,
  estimateExternalPayment,
  payExternalPaymentCode,
  prepareTransferToken,
  savePendingPixWithdrawal,
} from '../lib/wallet';
import type { AccountIdentity, Contact } from '../types';
import { Avatar } from './Avatar';
import { QrScannerModal } from './QrScannerModal';

interface PayExternalModalProps {
  identity: AccountIdentity;
  contacts: Contact[];
  balanceUnits: number;
  brlRate: number;
  initialCode?: string;
  userPixKey?: string;
  requireAuthConfirm: (reason: string) => Promise<boolean>;
  onClose: () => void;
  onPaid: (info: {
    amountUnits: number;
    feeUnits: number;
    targetLabel: string;
    txid?: string;
    destinationPixKey?: string;
    memo?: string;
  }) => void;
}

export function PayExternalModal({
  identity,
  contacts,
  balanceUnits,
  brlRate,
  initialCode = '',
  userPixKey = '',
  requireAuthConfirm,
  onClose,
  onPaid,
}: PayExternalModalProps) {
  const savedBridgeUrl = lsGet<string>(STORAGE_KEYS.pixBridgeUrl, '').trim();

  const [mode, setMode] = useState<'qr' | 'pix_out'>('qr');
  const [input, setInput] = useState(initialCode);
  const [amountInput, setAmountInput] = useState('');
  const [showScanner, setShowScanner] = useState(false);

  const [preview, setPreview] = useState<{
    code: string;
    amountUnits: number;
    maxFeeUnits: number;
    label: string;
    destinationPixKey?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<{ brl: number; label: string; isPix?: boolean } | null>(null);
  const [error, setError] = useState('');

  // Pix withdrawal state
  const [destPixKey, setDestPixKey] = useState(userPixKey);
  const [pixAmountInput, setPixAmountInput] = useState('');
  const [exchangerQuery, setExchangerQuery] = useState('');
  const [exchangers, setExchangers] = useState<Contact[]>(() =>
    contacts.filter((c) => c.pixKey && c.pk !== identity.pk),
  );
  const [selectedExchanger, setSelectedExchanger] = useState<Contact | null>(null);
  const [searchingEx, setSearchingEx] = useState(false);

  const needsAmount =
    isExternalHandle(input) || (isPaymentCode(input) && decodePaymentCodeUnits(input) === null);

  async function handleCheck(e: React.FormEvent) {
    e.preventDefault();
    const clean = input.trim().replace(/^lightning:/i, '');
    if (!clean) {
      setError('Cole um código de pagamento ou endereço (ex: maria@carteira.com).');
      return;
    }

    if (looksLikePixCode(clean)) {
      setError(
        'Esse é um QR Code Pix de banco. Para sacar para Pix, use a aba "Sacar para Pix" acima.',
      );
      return;
    }

    setError('');
    setLoading(true);
    try {
      let paymentCode = clean;
      let label = 'Código QR externo';

      if (isExternalHandle(clean)) {
        const brl = parseBrlInput(amountInput);
        if (brl <= 0) {
          throw new Error('Digite o valor em reais que deseja enviar.');
        }
        const units = brlToUnits(brl, brlRate);
        paymentCode = await requestPaymentCodeForHandle(clean, units);
        label = clean;
      } else if (!isPaymentCode(clean)) {
        throw new Error('Esse código não parece ser um código de pagamento válido.');
      }

      const est = await estimateExternalPayment(paymentCode);
      setPreview({
        code: paymentCode,
        amountUnits: est.amountUnits,
        maxFeeUnits: est.maxFeeUnits,
        label,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ler esse código.');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmPay() {
    if (!preview) return;
    setError('');
    const confirmed = await requireAuthConfirm(
      `Confirmar pagamento de ${formatBrl(unitsToBrl(preview.amountUnits, brlRate))}`,
    );
    if (!confirmed) return;

    setPaying(true);
    try {
      const res = await payExternalPaymentCode(preview.code, preview.amountUnits);
      const paidBrl = unitsToBrl(res.amountUnits, brlRate);
      onPaid({
        amountUnits: res.amountUnits,
        feeUnits: res.feeUnits,
        targetLabel: preview.label,
        destinationPixKey: preview.destinationPixKey,
        memo: preview.destinationPixKey
          ? `Saque para Pix (${preview.destinationPixKey})`
          : undefined,
      });
      setDone({
        brl: paidBrl,
        label: preview.label,
        isPix: Boolean(preview.destinationPixKey),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível pagar esse código.');
    } finally {
      setPaying(false);
    }
  }

  async function handleSearchExchangers() {
    setError('');
    setSearchingEx(true);
    try {
      const found = await searchPixExchangers(
        exchangerQuery,
        contacts.filter((c) => c.pk !== identity.pk),
      );
      const list = found.filter((c) => c.pk !== identity.pk && c.pixKey);
      setExchangers(list);
      if (list.length === 0) {
        setError('Nenhum trocador encontrado agora. Tente buscar por outro nome.');
      }
    } catch {
      setError('Sem conexão para buscar na rede agora.');
    } finally {
      setSearchingEx(false);
    }
  }

  async function handleBridgePixWithdraw() {
    if (!savedBridgeUrl) return;
    setError('');
    const brl = parseBrlInput(pixAmountInput);
    if (brl <= 0) {
      setError('Digite o valor em reais que você quer sacar.');
      return;
    }
    let cleanKey: string;
    try {
      cleanKey = normalizePixKey(destPixKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chave Pix inválida.');
      return;
    }

    const units = brlToUnits(brl, brlRate);
    setLoading(true);
    try {
      const bridgeRes = await requestPixBridgeWithdraw(savedBridgeUrl, {
        pixKey: cleanKey,
        amountBrl: brl,
        amountUnits: units,
      });
      const est = await estimateExternalPayment(bridgeRes.paymentCode);
      setPreview({
        code: bridgeRes.paymentCode,
        amountUnits: est.amountUnits,
        maxFeeUnits: est.maxFeeUnits,
        label: `Pix (${cleanKey})`,
        destinationPixKey: cleanKey,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao preparar saque na ponte Pix.');
    } finally {
      setLoading(false);
    }
  }

  async function handleP2pPixWithdraw(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const brl = parseBrlInput(pixAmountInput);
    if (brl <= 0) {
      setError('Digite o valor em reais que você quer sacar.');
      return;
    }
    if (!selectedExchanger) {
      setError('Escolha abaixo quem vai enviar o Pix para você.');
      return;
    }
    let cleanKey: string;
    try {
      cleanKey = normalizePixKey(destPixKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Digite sua Chave Pix de destino.');
      return;
    }

    const units = brlToUnits(brl, brlRate);
    if (units > balanceUnits) {
      setError(
        `Saldo insuficiente. Você tem ${formatBrl(unitsToBrl(balanceUnits, brlRate))} disponíveis.`,
      );
      return;
    }

    const confirmed = await requireAuthConfirm(
      `Confirmar saque Pix de ${formatBrl(brl)} via ${selectedExchanger.name}`,
    );
    if (!confirmed) return;

    setPaying(true);
    try {
      const txid = generatePixTxid();
      const requestId = crypto.randomUUID();
      const prepared = await prepareTransferToken(
        units,
        { recipientPk: selectedExchanger.pk, recipientName: selectedExchanger.name },
        `Saque Pix (${txid})`,
      );

      try {
        await sendPixWithdrawRequest(skBytesFromIdentity(identity), selectedExchanger.pk, {
          type: 'mandagrana.pix_withdraw.v1',
          requestId,
          txid,
          amountBrl: brl,
          amountUnits: prepared.units,
          destinationPixKey: cleanKey,
          token: prepared.token,
        });
        clearPendingOutboundItem(prepared.pendingId);
      } catch (sendErr) {
        try {
          await claimDigitalMoney(prepared.token);
          clearPendingOutboundItem(prepared.pendingId);
        } catch {
          // recovered automatically if offline
        }
        throw sendErr;
      }

      savePendingPixWithdrawal({
        requestId,
        txid,
        exchangerPk: selectedExchanger.pk,
        exchangerName: selectedExchanger.name,
        destinationPixKey: cleanKey,
        amountBrl: brl,
        amountUnits: prepared.units,
        token: prepared.token,
        createdAt: Math.floor(Date.now() / 1000),
      });

      onPaid({
        amountUnits: prepared.units,
        feeUnits: 0,
        targetLabel: selectedExchanger.name,
        txid,
        destinationPixKey: cleanKey,
        memo: `Saque Pix (${txid})`,
      });
      setDone({
        brl,
        label: `Pedido enviado para ${selectedExchanger.name} (Pix: ${cleanKey})`,
        isPix: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar o pedido de saque.');
    } finally {
      setPaying(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Pagar QR ou Sacar</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        {!done && !preview && (
          <div className="tabs-pill">
            <button
              type="button"
              className={`tab-pill-btn ${mode === 'qr' ? 'active' : ''}`}
              onClick={() => {
                setMode('qr');
                setError('');
              }}
            >
              Pagar código QR
            </button>
            <button
              type="button"
              className={`tab-pill-btn ${mode === 'pix_out' ? 'active' : ''}`}
              onClick={() => {
                setMode('pix_out');
                setError('');
              }}
            >
              Sacar para Pix
            </button>
          </div>
        )}

        {done ? (
          <div style={{ textAlign: 'center', padding: '16px 4px' }}>
            <CheckCircle2 size={54} color="#00a86b" style={{ margin: '0 auto 12px' }} />
            <h3 style={{ margin: '0 0 6px' }}>
              {done.isPix ? 'Pedido de saque enviado!' : 'Pagamento enviado!'}
            </h3>
            <p className="muted" style={{ margin: '0 0 18px' }}>
              Valor: <strong>{formatBrl(done.brl)}</strong> — {done.label}.
              {done.isPix &&
                ' Assim que o trocador fizer o Pix, o valor cai na sua conta bancária.'}
            </p>
            <button type="button" className="btn btn-primary btn-full" onClick={onClose}>
              Concluir
            </button>
          </div>
        ) : preview ? (
          <div>
            <div className="card" style={{ background: 'var(--surface-muted)', marginBottom: 14 }}>
              <div className="muted">Destino</div>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>{preview.label}</div>

              <div className="muted">Valor</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 8 }}>
                {formatBrl(unitsToBrl(preview.amountUnits, brlRate))}
              </div>

              <div className="muted" style={{ fontSize: '0.8rem' }}>
                Reserva máxima de taxa externa:{' '}
                {formatBrl(unitsToBrl(preview.maxFeeUnits, brlRate))} (o que sobrar volta para seu
                saldo).
              </div>
            </div>

            {error && (
              <div className="alert alert-error" style={{ marginBottom: 12 }}>
                <span>{error}</span>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setPreview(null);
                  setError('');
                }}
              >
                Voltar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmPay}
                disabled={paying}
              >
                {paying ? 'Pagando...' : 'Confirmar pagamento'}
              </button>
            </div>
          </div>
        ) : mode === 'qr' ? (
          <form onSubmit={handleCheck}>
            <p className="muted" style={{ marginTop: 0 }}>
              Use seu saldo ({formatBrl(unitsToBrl(balanceUnits, brlRate))}) para pagar qualquer
              código Copia e Cola ou sacar para sua carteira externa.
            </p>

            <div className="field">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 6,
                }}
              >
                <label htmlFor="ext-pay-code" style={{ marginBottom: 0 }}>
                  Código de pagamento ou endereço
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
              <textarea
                id="ext-pay-code"
                className="textarea"
                rows={3}
                placeholder="Ex: joao@walletofsatoshi.com ou código Copia e Cola..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
            </div>

            {needsAmount && (
              <div className="field">
                <label htmlFor="ext-pay-val">Valor a enviar (R$)</label>
                <input
                  id="ext-pay-val"
                  className="input input-big"
                  inputMode="decimal"
                  placeholder="10,00"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                />
              </div>
            )}

            {error && (
              <div className="alert alert-error" style={{ marginBottom: 12 }}>
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
              <ScanLine size={18} />
              {loading ? 'Calculando...' : 'Continuar'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleP2pPixWithdraw}>
            <p className="muted" style={{ marginTop: 0 }}>
              Receba em <strong>Pix</strong> na sua conta bancária usando seu saldo do MandaGrana (
              {formatBrl(unitsToBrl(balanceUnits, brlRate))}).
            </p>

            <div className="field">
              <label htmlFor="pix-out-key">Sua Chave Pix para receber</label>
              <input
                id="pix-out-key"
                className="input"
                placeholder="CPF, celular (+55...), e-mail ou chave aleatória"
                value={destPixKey}
                onChange={(e) => setDestPixKey(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="pix-out-val">Valor do saque (R$)</label>
              <input
                id="pix-out-val"
                className="input input-big"
                inputMode="decimal"
                placeholder="20,00"
                value={pixAmountInput}
                onChange={(e) => setPixAmountInput(e.target.value)}
              />
            </div>

            {savedBridgeUrl && (
              <button
                type="button"
                className="btn btn-primary btn-full"
                style={{ marginBottom: 12 }}
                disabled={loading}
                onClick={() => void handleBridgePixWithdraw()}
              >
                <Landmark size={17} />
                {loading ? 'Consultando ponte...' : 'Sacar automático (Ponte Pix)'}
              </button>
            )}

            <div className="field">
              <label>Ou escolha um amigo / trocador Pix</label>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <input
                  className="input"
                  placeholder="Filtrar por nome ou chave..."
                  value={exchangerQuery}
                  onChange={(e) => setExchangerQuery(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={searchingEx}
                  onClick={() => void handleSearchExchangers()}
                >
                  {searchingEx ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
                  Buscar
                </button>
              </div>

              {exchangers.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 170, overflowY: 'auto' }}>
                  {exchangers.map((ex) => {
                    const active = selectedExchanger?.pk === ex.pk;
                    return (
                      <button
                        key={ex.pk}
                        type="button"
                        className="list-item"
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          borderColor: active ? 'var(--primary)' : undefined,
                          background: active ? 'var(--primary-soft)' : undefined,
                        }}
                        onClick={() => setSelectedExchanger(ex)}
                      >
                        <div className="list-item-left">
                          <Avatar name={ex.name} picture={ex.picture} size={34} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{ex.name}</div>
                            <div className="muted" style={{ fontSize: '0.74rem' }}>
                              {shortAccountCode(ex.accountCode)}
                            </div>
                          </div>
                        </div>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary-dark)' }}>
                          {active ? 'Selecionado' : 'Escolher'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {error && (
              <div className="alert alert-error" style={{ marginBottom: 12 }}>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={paying || !selectedExchanger}
            >
              <Send size={17} />
              {paying ? 'Enviando pedido...' : 'Enviar pedido de saque Pix'}
            </button>
          </form>
        )}

        {showScanner && (
          <QrScannerModal
            title="Ler código para pagamento"
            onScan={(val) => {
              setShowScanner(false);
              setInput(val);
              setError('');
            }}
            onClose={() => setShowScanner(false)}
          />
        )}
      </div>
    </div>
  );
}
