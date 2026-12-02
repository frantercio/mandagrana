import { useState } from 'react';
import { AlertTriangle, CheckCircle2, X, XCircle } from 'lucide-react';
import { formatBrl, formatDateTime, unitsToBrl } from '../lib/currency';
import { skBytesFromIdentity } from '../lib/identity';
import { sendEncryptedTransfer } from '../lib/network';
import {
  claimDigitalMoney,
  clearPendingOutboundItem,
  prepareTransferToken,
} from '../lib/wallet';
import type { AccountIdentity, IncomingPixRequest } from '../types';

interface PixRequestsModalProps {
  identity: AccountIdentity;
  requests: IncomingPixRequest[];
  balanceUnits: number;
  brlRate: number;
  onApproved: (req: IncomingPixRequest, sentUnits: number) => void;
  onDeclined: (req: IncomingPixRequest) => void;
  onClose: () => void;
}

export function PixRequestsModal({
  identity,
  requests,
  balanceUnits,
  brlRate,
  onApproved,
  onDeclined,
  onClose,
}: PixRequestsModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const pending = requests.filter((r) => r.status === 'pending');

  async function handleApprove(req: IncomingPixRequest) {
    setError('');
    setBusyId(req.id);
    try {
      if (balanceUnits < req.amountUnits) {
        throw new Error(
          `Seu saldo atual (${formatBrl(unitsToBrl(balanceUnits, brlRate))}) é menor que ${formatBrl(req.amountBrl)}. Deposite antes de liberar.`,
        );
      }

      const prepared = await prepareTransferToken(
        req.amountUnits,
        { recipientPk: req.senderPk, recipientName: req.senderName },
        `Recarga Pix (${req.txid})`,
      );
      try {
        await sendEncryptedTransfer(skBytesFromIdentity(identity), req.senderPk, {
          type: 'mandagrana.transfer.v1',
          transferId: req.requestId,
          amountUnits: prepared.units,
          brlHint: req.amountBrl,
          memo: `Recarga Pix (${req.txid})`,
          token: prepared.token,
        });
        clearPendingOutboundItem(prepared.pendingId);
      } catch (err) {
        try {
          await claimDigitalMoney(prepared.token);
          clearPendingOutboundItem(prepared.pendingId);
        } catch {
          // recovered on next startup if offline
        }
        throw err;
      }

      onApproved(req, prepared.units);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao liberar saldo.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Pedidos de Recarga via Pix</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="alert alert-warning" style={{ marginBottom: 14 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>Sempre confira no aplicativo do seu banco primeiro!</strong> Só clique em confirmar depois que o Pix realmente tiver caído na sua conta bancária.
          </span>
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginBottom: 12 }}>
            <span>{error}</span>
          </div>
        )}

        {pending.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '20px 8px' }}>
            <p className="muted" style={{ margin: 0 }}>
              Nenhum pedido de Pix aguardando conferência no momento.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {pending.map((req) => (
              <div
                key={req.id}
                style={{
                  padding: 14,
                  borderRadius: 16,
                  border: '1px solid var(--border)',
                  background: 'var(--surface-muted)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                  <strong style={{ fontSize: '0.96rem' }}>{req.senderName}</strong>
                  <strong style={{ fontSize: '1.05rem', color: 'var(--primary-dark)' }}>
                    {formatBrl(req.amountBrl)}
                  </strong>
                </div>
                <div className="muted" style={{ fontSize: '0.8rem', marginBottom: 10 }}>
                  Código do Pix (Identificador): <strong>{req.txid}</strong>
                  <br />
                  Chave usada: {req.pixKeyUsed} • {formatDateTime(req.createdAt)}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busyId === req.id}
                    onClick={() => onDeclined(req)}
                  >
                    <XCircle size={15} />
                    Não caiu
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyId === req.id}
                    onClick={() => void handleApprove(req)}
                  >
                    <CheckCircle2 size={15} />
                    {busyId === req.id ? 'Enviando...' : 'Confirmar e liberar'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
