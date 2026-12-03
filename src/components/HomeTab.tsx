import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  Clock,
  Eye,
  EyeOff,
  HelpCircle,
  Landmark,
  PlusCircle,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Send,
} from 'lucide-react';
import { formatBrl, formatDateTime, unitsToBrl } from '../lib/currency';
import type { PendingDeposit, PendingPixWithdrawal, TransactionRecord } from '../types';

interface HomeTabProps {
  balanceUnits: number;
  brlRate: number;
  hideBalance: boolean;
  onToggleHideBalance: () => void;
  pendingDeposits: PendingDeposit[];
  pendingPixCount: number;
  pendingPixWithdrawals: PendingPixWithdrawal[];
  transactions: TransactionRecord[];
  syncingInbox: boolean;
  onSyncNow: () => void;
  onGoTransfer: () => void;
  onOpenDeposit: () => void;
  onOpenReceive: () => void;
  onOpenPayExternal: () => void;
  onOpenQrScanner: () => void;
  onCheckPendingDeposit: (deposit: PendingDeposit) => void;
  onOpenPixRequests: () => void;
  onReclaimPixWithdrawal: (item: PendingPixWithdrawal) => void;
  onSelectTransaction: (tx: TransactionRecord) => void;
  onOpenGuide: () => void;
}

export function HomeTab({
  balanceUnits,
  brlRate,
  hideBalance,
  onToggleHideBalance,
  pendingDeposits,
  pendingPixCount,
  pendingPixWithdrawals,
  transactions,
  syncingInbox,
  onSyncNow,
  onGoTransfer,
  onOpenDeposit,
  onOpenReceive,
  onOpenPayExternal,
  onOpenQrScanner,
  onCheckPendingDeposit,
  onOpenPixRequests,
  onReclaimPixWithdrawal,
  onSelectTransaction,
  onOpenGuide,
}: HomeTabProps) {
  const [txFilter, setTxFilter] = useState<'all' | 'in' | 'out'>('all');
  const [txQuery, setTxQuery] = useState('');
  const [showAllTx, setShowAllTx] = useState(false);

  const balanceBrl = unitsToBrl(balanceUnits, brlRate);

  function txTitle(tx: TransactionRecord): string {
    switch (tx.type) {
      case 'received':
        return tx.counterpartyName ? `Recebido de ${tx.counterpartyName}` : 'Dinheiro recebido';
      case 'sent':
        return tx.counterpartyName ? `Enviado para ${tx.counterpartyName}` : 'Transferência enviada';
      case 'deposit':
        return 'Depósito na conta';
      case 'withdrawal':
        if (tx.destinationPixKey) {
          return tx.counterpartyName
            ? `Saque Pix (${tx.counterpartyName})`
            : 'Saque para Pix';
        }
        return tx.counterpartyName ? `Pago para ${tx.counterpartyName}` : 'Pagamento de código QR';
    }
  }

  const filteredTx = transactions.filter((tx) => {
    const isIncoming = tx.type === 'received' || tx.type === 'deposit';
    if (txFilter === 'in' && !isIncoming) return false;
    if (txFilter === 'out' && isIncoming) return false;
    const q = txQuery.trim().toLowerCase();
    if (!q) return true;
    const title = txTitle(tx).toLowerCase();
    return (
      title.includes(q) ||
      (tx.memo && tx.memo.toLowerCase().includes(q)) ||
      (tx.destinationPixKey && tx.destinationPixKey.toLowerCase().includes(q)) ||
      (tx.txid && tx.txid.toLowerCase().includes(q))
    );
  });

  const visibleTx = showAllTx ? filteredTx : filteredTx.slice(0, 12);

  return (
    <>
      <div className="balance-card">
        <div className="balance-header">
          <span>Seu saldo disponível</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="icon-btn-ghost"
              onClick={onSyncNow}
              title="Verificar novos recebimentos"
            >
              <RefreshCw size={15} className={syncingInbox ? 'spin' : ''} />
              {syncingInbox ? 'Buscando...' : 'Atualizar'}
            </button>
            <button
              type="button"
              className="icon-btn-ghost"
              onClick={onToggleHideBalance}
              aria-label={hideBalance ? 'Mostrar saldo' : 'Esconder saldo'}
            >
              {hideBalance ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
          </div>
        </div>

        <div className="balance-value">
          {hideBalance ? 'R$ •••••' : formatBrl(balanceBrl)}
        </div>
        <div className="balance-sub">
          Pronto para transferir na hora, sem taxa entre amigos.
        </div>
      </div>

      <div className="quick-actions">
        <button type="button" className="action-tile" onClick={onGoTransfer}>
          <span className="action-icon">
            <Send size={20} />
          </span>
          <span>Transferir</span>
        </button>

        <button type="button" className="action-tile" onClick={onOpenDeposit}>
          <span className="action-icon">
            <PlusCircle size={20} />
          </span>
          <span>Depositar</span>
        </button>

        <button type="button" className="action-tile" onClick={onOpenReceive}>
          <span className="action-icon">
            <QrCode size={20} />
          </span>
          <span>Cobrar</span>
        </button>

        <button type="button" className="action-tile" onClick={onOpenPayExternal}>
          <span className="action-icon">
            <ScanLine size={20} />
          </span>
          <span>Pagar / Pix</span>
        </button>
      </div>

      <button type="button" className="btn btn-secondary btn-full" onClick={onOpenQrScanner}>
        <Camera size={17} />
        Ler QR Code com a câmera
      </button>

      {pendingPixCount > 0 && (
        <div className="card" style={{ borderColor: '#00a86b', background: '#ecfdf5' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="action-icon" style={{ width: 38, height: 38 }}>
                <Landmark size={18} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#065f46' }}>
                  {pendingPixCount}{' '}
                  {pendingPixCount === 1 ? 'pedido de Pix recebido' : 'pedidos de Pix recebidos'}
                </div>
                <div className="muted" style={{ fontSize: '0.78rem' }}>
                  Confira no seu banco antes de liberar ou resgatar.
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenPixRequests}>
              Conferir
            </button>
          </div>
        </div>
      )}

      {pendingPixWithdrawals.length > 0 && (
        <div className="card" style={{ borderColor: '#3b82f6', background: '#eff6ff' }}>
          <div className="section-title" style={{ color: '#1e3a8a', marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Clock size={16} />
              Saque para Pix aguardando
            </span>
          </div>
          {pendingPixWithdrawals.map((w) => (
            <div
              key={w.requestId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                paddingTop: 6,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                  {formatBrl(w.amountBrl)} → {w.exchangerName}
                </div>
                <div className="muted" style={{ fontSize: '0.78rem' }}>
                  Chave: {w.destinationPixKey}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onReclaimPixWithdrawal(w)}
              >
                Recuperar
              </button>
            </div>
          ))}
        </div>
      )}

      {pendingDeposits.length > 0 && (
        <div className="card" style={{ borderColor: '#f59e0b', background: '#fffbeb' }}>
          <div className="section-title" style={{ color: '#92400e', marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Clock size={16} />
              Depósito aguardando pagamento
            </span>
          </div>
          {pendingDeposits.map((dep) => (
            <div
              key={dep.quoteId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                paddingTop: 6,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                  {formatBrl(dep.amountBrl)}
                </div>
                <div className="muted" style={{ fontSize: '0.78rem' }}>
                  Criado em {formatDateTime(dep.createdAt)}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onCheckPendingDeposit(dep)}
              >
                Verificar agora
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="section-title">
          <span>Últimas movimentações</span>
          <span className="muted" style={{ fontWeight: 500, fontSize: '0.8rem' }}>
            {filteredTx.length} {filteredTx.length === 1 ? 'registro' : 'registros'}
          </span>
        </div>

        {transactions.length > 0 && (
          <>
            <div className="filter-chips">
              <button
                type="button"
                className={`filter-chip ${txFilter === 'all' ? 'active' : ''}`}
                onClick={() => setTxFilter('all')}
              >
                Tudo
              </button>
              <button
                type="button"
                className={`filter-chip ${txFilter === 'in' ? 'active' : ''}`}
                onClick={() => setTxFilter('in')}
              >
                Entradas
              </button>
              <button
                type="button"
                className={`filter-chip ${txFilter === 'out' ? 'active' : ''}`}
                onClick={() => setTxFilter('out')}
              >
                Saídas
              </button>
            </div>

            {transactions.length > 4 && (
              <div style={{ position: 'relative', marginBottom: 10 }}>
                <Search
                  size={15}
                  color="#6b7280"
                  style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 36, fontSize: '0.88rem' }}
                  placeholder="Filtrar por nome, recado ou Pix..."
                  value={txQuery}
                  onChange={(e) => setTxQuery(e.target.value)}
                />
              </div>
            )}
          </>
        )}

        {transactions.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '18px 8px' }}>
            <p className="muted" style={{ margin: '0 0 12px' }}>
              Você ainda não fez nenhuma movimentação.
            </p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDeposit}>
              Fazer primeiro depósito
            </button>
          </div>
        ) : filteredTx.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '16px 8px' }}>
            <p className="muted" style={{ margin: 0 }}>
              Nenhuma movimentação encontrada para este filtro.
            </p>
          </div>
        ) : (
          <div className="tx-list">
            {visibleTx.map((tx) => {
              const isIncoming = tx.type === 'received' || tx.type === 'deposit';
              const brl = tx.amountBrlSnapshot > 0 ? tx.amountBrlSnapshot : unitsToBrl(tx.amountUnits, brlRate);
              return (
                <button
                  key={tx.id}
                  type="button"
                  className="tx-row tx-row-btn"
                  onClick={() => onSelectTransaction(tx)}
                  title="Ver comprovante"
                >
                  <div className="tx-left">
                    <div className={`tx-badge ${isIncoming ? 'in' : 'out'}`}>
                      {isIncoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="tx-title">{txTitle(tx)}</div>
                      <div className="tx-sub">
                        {formatDateTime(tx.createdAt)}
                        {tx.memo ? ` • ${tx.memo}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className={`tx-amount ${isIncoming ? 'in' : ''}`}>
                    {isIncoming ? '+' : '-'} {formatBrl(brl)}
                  </div>
                </button>
              );
            })}

            {filteredTx.length > 12 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm btn-full"
                onClick={() => setShowAllTx((v) => !v)}
              >
                {showAllTx ? 'Mostrar menos' : `Ver todas (${filteredTx.length})`}
              </button>
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        className="card"
        onClick={onOpenGuide}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          cursor: 'pointer',
          textAlign: 'left',
          width: '100%',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="action-icon" style={{ borderRadius: 12 }}>
            <HelpCircle size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.93rem' }}>
              Como funciona sem banco no meio?
            </div>
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              Explicação rápida e direta, sem palavras difíceis.
            </div>
          </div>
        </div>
        <span style={{ color: 'var(--primary-dark)', fontWeight: 700, fontSize: '0.85rem' }}>
          Ver
        </span>
      </button>
    </>
  );
}
