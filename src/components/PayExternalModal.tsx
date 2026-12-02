import { useState } from 'react';
import { CheckCircle2, ScanLine, X } from 'lucide-react';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../lib/currency';
import {
  decodePaymentCodeUnits,
  isExternalHandle,
  isPaymentCode,
  requestPaymentCodeForHandle,
} from '../lib/lnurl';
import { estimateExternalPayment, payExternalPaymentCode } from '../lib/wallet';

interface PayExternalModalProps {
  balanceUnits: number;
  brlRate: number;
  onClose: () => void;
  onPaid: (amountUnits: number, feeUnits: number, targetLabel: string) => void;
}

export function PayExternalModal({
  balanceUnits,
  brlRate,
  onClose,
  onPaid,
}: PayExternalModalProps) {
  const [input, setInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [preview, setPreview] = useState<{
    code: string;
    amountUnits: number;
    maxFeeUnits: number;
    label: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState<{ brl: number; label: string } | null>(null);
  const [error, setError] = useState('');

  const needsAmount = isExternalHandle(input) || (isPaymentCode(input) && decodePaymentCodeUnits(input) === null);

  async function handleCheck(e: React.FormEvent) {
    e.preventDefault();
    const clean = input.trim().replace(/^lightning:/i, '');
    if (!clean) {
      setError('Cole um código de pagamento ou endereço (ex: maria@carteira.com).');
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
    setPaying(true);
    try {
      const res = await payExternalPaymentCode(preview.code, preview.amountUnits);
      const paidBrl = unitsToBrl(res.amountUnits, brlRate);
      onPaid(res.amountUnits, res.feeUnits, preview.label);
      setDone({ brl: paidBrl, label: preview.label });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível pagar esse código.');
    } finally {
      setPaying(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Pagar código externo ou sacar</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        {done ? (
          <div style={{ textAlign: 'center', padding: '16px 4px' }}>
            <CheckCircle2 size={54} color="#00a86b" style={{ margin: '0 auto 12px' }} />
            <h3 style={{ margin: '0 0 6px' }}>Pagamento enviado!</h3>
            <p className="muted" style={{ margin: '0 0 18px' }}>
              Você pagou <strong>{formatBrl(done.brl)}</strong> para <strong>{done.label}</strong>.
            </p>
            <button type="button" className="btn btn-primary btn-full" onClick={onClose}>
              Concluir
            </button>
          </div>
        ) : !preview ? (
          <form onSubmit={handleCheck}>
            <p className="muted" style={{ marginTop: 0 }}>
              Use seu saldo ({formatBrl(unitsToBrl(balanceUnits, brlRate))}) para pagar qualquer código Copia e Cola ou sacar para sua carteira externa.
            </p>

            <div className="field">
              <label htmlFor="ext-pay-code">Cole o código de pagamento ou endereço</label>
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
          <div>
            <div className="card" style={{ background: 'var(--surface-muted)', marginBottom: 14 }}>
              <div className="muted">Destino</div>
              <div style={{ fontWeight: 700, marginBottom: 10 }}>{preview.label}</div>

              <div className="muted">Valor</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: 8 }}>
                {formatBrl(unitsToBrl(preview.amountUnits, brlRate))}
              </div>

              <div className="muted" style={{ fontSize: '0.8rem' }}>
                Reserva máxima de taxa externa: {formatBrl(unitsToBrl(preview.maxFeeUnits, brlRate))}{' '}
                (o que sobrar volta para seu saldo).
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
        )}
      </div>
    </div>
  );
}
