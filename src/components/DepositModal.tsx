import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2, X } from 'lucide-react';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../lib/currency';
import { checkAndCreditDeposit, createDepositOrder } from '../lib/wallet';
import type { PendingDeposit } from '../types';
import { QrCodeBox } from './QrCodeBox';

interface DepositModalProps {
  brlRate: number;
  initialPending?: PendingDeposit | null;
  onClose: () => void;
  onDeposited: (amountUnits: number, amountBrl: number) => void;
}

export function DepositModal({
  brlRate,
  initialPending = null,
  onClose,
  onDeposited,
}: DepositModalProps) {
  const [amountInput, setAmountInput] = useState('10,00');
  const [pending, setPending] = useState<PendingDeposit | null>(initialPending);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [doneBrl, setDoneBrl] = useState<number | null>(null);
  const [error, setError] = useState('');

  async function handleGenerate(e: React.FormEvent) {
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
      setPending(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar cobrança de depósito.');
    } finally {
      setLoading(false);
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

  function copyCode() {
    if (!pending) return;
    navigator.clipboard.writeText(pending.paymentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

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
        ) : !pending ? (
          <form onSubmit={handleGenerate}>
            <p className="muted" style={{ marginTop: 0 }}>
              Escolha quanto quer colocar no app. Você paga o QR Code usando um aplicativo parceiro (como Wallet of Satoshi, Bipa, Blink ou Alby) e o saldo cai na hora.
            </p>

            <div className="field">
              <label htmlFor="dep-val">Valor do depósito (R$)</label>
              <input
                id="dep-val"
                className="input input-big"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="10,00"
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

            {error && (
              <div className="alert alert-error" style={{ marginBottom: 14 }}>
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
              {loading ? 'Gerando QR Code...' : 'Gerar QR Code de depósito'}
            </button>
          </form>
        ) : (
          <div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.86rem', color: '#6b7280' }}>Valor a depositar</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800 }}>
                {formatBrl(pending.amountBrl)}
              </div>
            </div>

            <div className="qr-wrap">
              <QrCodeBox value={pending.paymentCode} size={210} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: '#059669', fontWeight: 600 }}>
                <Loader2 size={14} className="spin" />
                Aguardando você pagar... (atualiza sozinho)
              </div>
            </div>

            <div className="code-box" style={{ marginBottom: 10 }}>
              {pending.paymentCode.slice(0, 68)}...
            </div>

            {error && (
              <div className="alert alert-warning" style={{ marginBottom: 10 }}>
                <span>{error}</span>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-full" onClick={copyCode}>
                <Copy size={17} />
                {copied ? 'Código copiado!' : 'Copiar código Copia e Cola'}
              </button>

              <button
                type="button"
                className="btn btn-primary btn-full"
                onClick={() => verifyPayment(false)}
                disabled={checking}
              >
                {checking ? 'Conferindo...' : 'Já paguei, confirmar agora'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
