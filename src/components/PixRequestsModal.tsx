import { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, X, XCircle } from 'lucide-react';
import { formatBrl, formatDateTime, unitsToBrl } from '../lib/currency';
import { skBytesFromIdentity } from '../lib/identity';
import { sendEncryptedTransfer, sendPixWithdrawDeclined } from '../lib/network';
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
  requireAuthConfirm: (reason: string) => Promise<boolean>;
  onApprovedDeposit: (req: IncomingPixRequest, sentUnits: number) => void;
  onApprovedWithdraw: (req: IncomingPixRequest, claimedUnits: number) => void;
  onDeclined: (req: IncomingPixRequest) => void;
  onClose: () => void;
}

export function PixRequestsModal({
  identity,
  requests,
  balanceUnits,
  brlRate,
  requireAuthConfirm,
  onApprovedDeposit,
  onApprovedWithdraw,
  onDeclined,
  onClose,
}: PixRequestsModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const pending = requests.filter((r) => r.status === 'pending');

  async function handleApproveDeposit(req: IncomingPixRequest) {
    setError('');
    if (balanceUnits < req.amountUnits) {
      setError(
        `Seu saldo atual (${formatBrl(unitsToBrl(balanceUnits, brlRate))}) é menor que ${formatBrl(req.amountBrl)}. Deposite antes de liberar.`,
      );
      return;
    }

    const confirmed = await requireAuthConfirm(
      `Liberar ${formatBrl(req.amountBrl)} para ${req.senderName}`,
    );
    if (!confirmed) return;

    setBusyId(req.id);
    try {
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

      onApprovedDeposit(req, prepared.units);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao liberar saldo.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAcceptWithdraw(req: IncomingPixRequest) {
    if (!req.token) {
      setError('Este pedido de saque não trouxe o comprovante de saldo.');
      return;
    }
    setError('');
    setBusyId(req.id);
    try {
      const claimed = await claimDigitalMoney(req.token);
      onApprovedWithdraw(req, claimed.units);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível resgatar esse saldo. O remetente pode já ter cancelado o pedido.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDecline(req: IncomingPixRequest) {
    setError('');
    if (req.kind === 'withdraw') {
      setBusyId(req.id);
      try {
        await sendPixWithdrawDeclined(skBytesFromIdentity(identity), req.senderPk, {
          type: 'mandagrana.pix_withdraw_declined.v1',
          requestId: req.requestId,
          reason: 'O trocador recusou ou não pôde fazer o Pix agora.',
        }).catch(() => undefined);
      } finally {
        setBusyId(null);
      }
    }
    onDeclined(req);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Pedidos de Pix</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="alert alert-warning" style={{ marginBottom: 14 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>Sempre confira no aplicativo do seu banco!</strong> Em recargas, só libere
            depois que o Pix cair. Em saques, só clique em confirmar depois de enviar o Pix ao seu
            amigo.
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
            {pending.map((req) => {
              const isWithdraw = req.kind === 'withdraw';
              return (
                <div
                  key={req.id}
                  style={{
                    padding: 14,
                    borderRadius: 16,
                    border: '1px solid var(--border)',
                    background: 'var(--surface-muted)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      marginBottom: 6,
                    }}
                  >
                    <div>
                      <span
                        className="filter-chip active"
                        style={{
                          fontSize: '0.7rem',
                          padding: '2px 8px',
                          marginBottom: 4,
                          display: 'inline-block',
                        }}
                      >
                        {isWithdraw ? 'SAQUE PARA PIX' : 'DEPÓSITO VIA PIX'}
                      </span>
                      <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>{req.senderName}</div>
                    </div>
                    <strong style={{ fontSize: '1.05rem', color: 'var(--primary-dark)' }}>
                      {formatBrl(req.amountBrl)}
                    </strong>
                  </div>

                  <div className="muted" style={{ fontSize: '0.8rem', marginBottom: 10 }}>
                    Identificador: <strong>{req.txid}</strong>
                    <br />
                    {isWithdraw ? 'Pagar para Chave Pix: ' : 'Chave usada: '}
                    <strong>{req.pixKeyUsed}</strong> • {formatDateTime(req.createdAt)}
                  </div>

                  {isWithdraw && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm btn-full"
                      style={{ marginBottom: 8 }}
                      onClick={() => {
                        void navigator.clipboard.writeText(req.pixKeyUsed);
                        setCopiedId(req.id);
                        setTimeout(() => setCopiedId(null), 2000);
                      }}
                    >
                      {copiedId === req.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === req.id ? 'Chave Pix copiada!' : 'Copiar Chave Pix do amigo'}
                    </button>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={busyId === req.id}
                      onClick={() => void handleDecline(req)}
                    >
                      <XCircle size={15} />
                      {isWithdraw ? 'Recusar' : 'Não caiu'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyId === req.id}
                      onClick={() =>
                        void (isWithdraw ? handleAcceptWithdraw(req) : handleApproveDeposit(req))
                      }
                    >
                      <CheckCircle2 size={15} />
                      {busyId === req.id
                        ? 'Processando...'
                        : isWithdraw
                          ? 'Já fiz o Pix (receber)'
                          : 'Confirmar e liberar'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
