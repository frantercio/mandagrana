import { useEffect, useState } from 'react';
import { ArrowDownLeft, Bell, CheckCheck, MessageCircle, PlusCircle, Trash2, X } from 'lucide-react';
import { formatDateTime } from '../lib/currency';
import {
  getNotificationPermissionState,
  requestNotificationPermission,
} from '../lib/notifications';
import type { AppNotificationItem } from '../types';

interface NotificationsModalProps {
  items: AppNotificationItem[];
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onEnableSystemNotifications: () => void;
  onClose: () => void;
}

export function NotificationsModal({
  items,
  onMarkAllRead,
  onClearAll,
  onEnableSystemNotifications,
  onClose,
}: NotificationsModalProps) {
  const [perm, setPerm] = useState<'granted' | 'denied' | 'prompt' | 'unsupported'>('prompt');

  useEffect(() => {
    void getNotificationPermissionState().then(setPerm);
  }, []);

  async function handleEnable() {
    const res = await requestNotificationPermission();
    setPerm(res);
    if (res === 'granted') {
      onEnableSystemNotifications();
    }
  }

  function renderIcon(kind: AppNotificationItem['kind']) {
    if (kind === 'deposit') return <PlusCircle size={18} />;
    if (kind === 'chat') return <MessageCircle size={18} />;
    if (kind === 'money') return <ArrowDownLeft size={18} />;
    return <Bell size={18} />;
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Avisos e Notificações</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        {perm === 'prompt' && (
          <div
            className="alert alert-warning"
            style={{ marginBottom: 14, flexDirection: 'column', gap: 10 }}
          >
            <span>
              Ative os avisos do celular para ser notificado na hora quando cair dinheiro ou chegar uma mensagem.
            </span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleEnable()}>
              <Bell size={15} />
              Ativar notificações no celular
            </button>
          </div>
        )}

        {items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '26px 8px' }}>
            <Bell size={32} color="#9ca3af" style={{ margin: '0 auto 10px' }} />
            <p className="muted" style={{ margin: 0 }}>
              Nenhum aviso recente ainda. Quando cair dinheiro ou chegar mensagem, aparece aqui na hora.
            </p>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onMarkAllRead}>
                <CheckCheck size={15} />
                Marcar como lidas
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onClearAll}>
                <Trash2 size={15} />
                Limpar tudo
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {items.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: 12,
                    borderRadius: 14,
                    border: '1px solid var(--border)',
                    background: item.read ? 'var(--surface)' : 'var(--primary-soft)',
                  }}
                >
                  <div className="action-icon" style={{ width: 36, height: 36, flexShrink: 0 }}>
                    {renderIcon(item.kind)}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{item.title}</div>
                    <div className="muted" style={{ fontSize: '0.82rem', color: 'var(--text)' }}>
                      {item.body}
                    </div>
                    <div className="muted" style={{ fontSize: '0.74rem', marginTop: 4 }}>
                      {formatDateTime(item.createdAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
