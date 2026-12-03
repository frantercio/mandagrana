import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { useState } from 'react';
import { Check, CheckCircle2, Copy, Share2, X } from 'lucide-react';
import { formatBrl, formatDateTime, unitsToBrl } from '../lib/currency';
import type { TransactionRecord } from '../types';

interface ReceiptModalProps {
  tx: TransactionRecord;
  brlRate: number;
  accountName: string;
  onClose: () => void;
}

function typeLabel(tx: TransactionRecord): string {
  switch (tx.type) {
    case 'received':
      return 'Transferência recebida';
    case 'sent':
      return 'Transferência enviada';
    case 'deposit':
      return 'Depósito na conta';
    case 'withdrawal':
      return tx.destinationPixKey ? 'Saque para Pix' : 'Pagamento externo';
  }
}

export function ReceiptModal({ tx, brlRate, accountName, onClose }: ReceiptModalProps) {
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);

  const isIncoming = tx.type === 'received' || tx.type === 'deposit';
  const brl = tx.amountBrlSnapshot > 0 ? tx.amountBrlSnapshot : unitsToBrl(tx.amountUnits, brlRate);
  const dateText = formatDateTime(tx.createdAt);

  const textSummary = [
    'COMPROVANTE MANDAGRANA',
    `Tipo: ${typeLabel(tx)}`,
    `Valor: ${formatBrl(brl)}`,
    `Data: ${dateText}`,
    `Conta: ${accountName}`,
    tx.counterpartyName ? `${isIncoming ? 'De' : 'Para'}: ${tx.counterpartyName}` : '',
    tx.destinationPixKey ? `Chave Pix: ${tx.destinationPixKey}` : '',
    tx.memo ? `Descrição: ${tx.memo}` : '',
    tx.txid ? `Código Pix: ${tx.txid}` : '',
    `Registro: ${tx.id}`,
  ]
    .filter(Boolean)
    .join('\n');

  async function renderReceiptPngBlob(): Promise<Blob | null> {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header band
    ctx.fillStyle = '#008a57';
    ctx.fillRect(0, 0, canvas.width, 190);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('MandaGrana', 48, 72);
    ctx.font = '500 22px sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillText('Comprovante de movimentação', 48, 112);

    // Card
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(36, 145, 648, 720, 24);
    ctx.fill();

    ctx.fillStyle = '#6b7280';
    ctx.font = '600 20px sans-serif';
    ctx.fillText(typeLabel(tx).toUpperCase(), 72, 206);

    ctx.fillStyle = isIncoming ? '#008a57' : '#111827';
    ctx.font = 'bold 54px sans-serif';
    ctx.fillText(`${isIncoming ? '+' : '-'} ${formatBrl(brl)}`, 72, 272);

    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(72, 312);
    ctx.lineTo(648, 312);
    ctx.stroke();

    const rows: Array<[string, string]> = [
      ['Status', tx.status === 'confirmed' ? 'Confirmado' : 'Em processamento'],
      ['Data e hora', dateText],
      ['Sua conta', accountName],
    ];
    if (tx.counterpartyName) {
      rows.push([isIncoming ? 'Quem enviou' : 'Destinatário', tx.counterpartyName]);
    }
    if (tx.destinationPixKey) {
      rows.push(['Chave Pix', tx.destinationPixKey]);
    }
    if (tx.memo) {
      rows.push(['Descrição', tx.memo.slice(0, 42)]);
    }
    if (tx.txid) {
      rows.push(['Identificador Pix', tx.txid]);
    }
    if (tx.feeUnits && tx.feeUnits > 0) {
      rows.push(['Taxa externa', formatBrl(unitsToBrl(tx.feeUnits, brlRate))]);
    }
    rows.push(['ID do registro', tx.id.slice(0, 32)]);

    let y = 368;
    for (const [label, val] of rows) {
      ctx.fillStyle = '#6b7280';
      ctx.font = '500 20px sans-serif';
      ctx.fillText(label, 72, y);
      ctx.fillStyle = '#111827';
      ctx.font = '600 22px sans-serif';
      ctx.fillText(val, 72, y + 30);
      y += 74;
      if (y > 820) break;
    }

    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
  }

  async function handleShareReceipt() {
    setSharing(true);
    try {
      const blob = await renderReceiptPngBlob();
      if (blob && Capacitor.isNativePlatform()) {
        const reader = new FileReader();
        const b64 = await new Promise<string>((resolve, reject) => {
          reader.onload = () => {
            const raw = String(reader.result || '');
            resolve(raw.split(',')[1] || '');
          };
          reader.onerror = () => reject(new Error('read failed'));
          reader.readAsDataURL(blob);
        });
        const fileName = `comprovante-mandagrana-${Date.now()}.png`;
        const saved = await Filesystem.writeFile({
          path: fileName,
          data: b64,
          directory: Directory.Cache,
        });
        await Share.share({
          title: 'Comprovante MandaGrana',
          text: textSummary,
          files: [saved.uri],
          dialogTitle: 'Compartilhar comprovante',
        });
        return;
      }

      if (blob && typeof File !== 'undefined' && navigator.share) {
        const file = new File([blob], `comprovante-mandagrana.png`, { type: 'image/png' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: 'Comprovante MandaGrana',
            text: textSummary,
            files: [file],
          });
          return;
        }
      }

      if (navigator.share) {
        await navigator.share({
          title: 'Comprovante MandaGrana',
          text: textSummary,
        });
        return;
      }

      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `comprovante-mandagrana-${Date.now()}.png`;
        a.click();
        URL.revokeObjectURL(url);
        return;
      }

      await navigator.clipboard.writeText(textSummary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      await navigator.clipboard.writeText(textSummary).catch(() => undefined);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Comprovante</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div
          className="card"
          style={{
            background: 'var(--surface-muted)',
            textAlign: 'center',
            marginBottom: 14,
          }}
        >
          <CheckCircle2 size={36} color="#00a86b" style={{ margin: '0 auto 6px' }} />
          <div className="muted" style={{ fontSize: '0.84rem' }}>
            {typeLabel(tx)}
          </div>
          <div
            style={{
              fontSize: '1.85rem',
              fontWeight: 800,
              color: isIncoming ? 'var(--primary-dark)' : 'var(--text)',
              marginTop: 4,
            }}
          >
            {isIncoming ? '+' : '-'} {formatBrl(brl)}
          </div>
        </div>

        <div className="receipt-rows">
          <div className="receipt-row">
            <span className="muted">Data e hora</span>
            <strong>{dateText}</strong>
          </div>
          {tx.counterpartyName && (
            <div className="receipt-row">
              <span className="muted">{isIncoming ? 'Quem enviou' : 'Destinatário'}</span>
              <strong>{tx.counterpartyName}</strong>
            </div>
          )}
          {tx.destinationPixKey && (
            <div className="receipt-row">
              <span className="muted">Chave Pix</span>
              <strong style={{ wordBreak: 'break-all' }}>{tx.destinationPixKey}</strong>
            </div>
          )}
          {tx.memo && (
            <div className="receipt-row">
              <span className="muted">Descrição</span>
              <strong>{tx.memo}</strong>
            </div>
          )}
          {tx.txid && (
            <div className="receipt-row">
              <span className="muted">Identificador Pix</span>
              <strong>{tx.txid}</strong>
            </div>
          )}
          {tx.feeUnits !== undefined && tx.feeUnits > 0 && (
            <div className="receipt-row">
              <span className="muted">Taxa externa</span>
              <strong>{formatBrl(unitsToBrl(tx.feeUnits, brlRate))}</strong>
            </div>
          )}
          <div className="receipt-row">
            <span className="muted">Registro</span>
            <span className="muted" style={{ fontSize: '0.78rem', wordBreak: 'break-all' }}>
              {tx.id}
            </span>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              void navigator.clipboard.writeText(textSummary);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? 'Copiado!' : 'Copiar texto'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={sharing}
            onClick={() => void handleShareReceipt()}
          >
            <Share2 size={16} />
            {sharing ? 'Gerando...' : 'Compartilhar'}
          </button>
        </div>
      </div>
    </div>
  );
}
