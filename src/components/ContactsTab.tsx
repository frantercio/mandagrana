import { useState } from 'react';
import { ArrowLeft, Camera, MessageCircle, Search, Send, UserPlus } from 'lucide-react';
import { formatBrl, formatDateTime, unitsToBrl } from '../lib/currency';
import {
  parseRecipientInput,
  shortAccountCode,
  skBytesFromIdentity,
} from '../lib/identity';
import {
  fetchContactProfile,
  searchPeopleOnNetwork,
  sendEncryptedChat,
} from '../lib/network';
import type { AccountIdentity, ChatEntry, Contact } from '../types';
import { Avatar } from './Avatar';
import { QrScannerModal } from './QrScannerModal';

interface ContactsTabProps {
  identity: AccountIdentity;
  contacts: Contact[];
  chatEntries: ChatEntry[];
  brlRate: number;
  onSaveContact: (contact: Contact) => void;
  onAddChatEntry: (entry: ChatEntry) => void;
  onSendMoneyTo: (contact: Contact) => void;
}

export function ContactsTab({
  identity,
  contacts,
  chatEntries,
  brlRate,
  onSaveContact,
  onAddChatEntry,
  onSendMoneyTo,
}: ContactsTabProps) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Contact[]>([]);
  const [error, setError] = useState('');
  const [activePeer, setActivePeer] = useState<Contact | null>(null);
  const [msgInput, setMsgInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [showScanner, setShowScanner] = useState(false);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;

    const parsed = parseRecipientInput(q);
    if (parsed.pk) {
      setSearching(true);
      setError('');
      try {
        const contact = await fetchContactProfile(parsed.pk);
        if (contact.pk === identity.pk) {
          setError('Esse código é o da sua própria conta.');
        } else {
          onSaveContact(contact);
          setActivePeer(contact);
          setQuery('');
          setResults([]);
        }
      } finally {
        setSearching(false);
      }
      return;
    }

    setSearching(true);
    setError('');
    try {
      const found = await searchPeopleOnNetwork(q);
      const filtered = found.filter((c) => c.pk !== identity.pk);
      setResults(filtered);
      if (filtered.length === 0) {
        setError('Nenhuma pessoa encontrada. Peça o Código da Conta do seu contato.');
      }
    } catch {
      setError('Sem conexão para buscar contatos agora.');
    } finally {
      setSearching(false);
    }
  }

  async function handleSendMsg(e: React.FormEvent) {
    e.preventDefault();
    if (!activePeer || !msgInput.trim()) return;
    const text = msgInput.trim();
    setSendingMsg(true);
    setError('');
    try {
      const msgId = crypto.randomUUID();
      await sendEncryptedChat(skBytesFromIdentity(identity), activePeer.pk, {
        type: 'mandagrana.chat.v1',
        msgId,
        text,
      });
      onAddChatEntry({
        id: msgId,
        peerPk: activePeer.pk,
        direction: 'out',
        text,
        createdAt: Math.floor(Date.now() / 1000),
      });
      setMsgInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar o recado.');
    } finally {
      setSendingMsg(false);
    }
  }

  if (activePeer) {
    const thread = chatEntries
      .filter((m) => m.peerPk === activePeer.pk)
      .sort((a, b) => a.createdAt - b.createdAt);

    return (
      <div className="card">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            paddingBottom: 12,
            borderBottom: '1px solid var(--border)',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="close-btn"
              onClick={() => setActivePeer(null)}
              aria-label="Voltar"
            >
              <ArrowLeft size={18} />
            </button>
            <Avatar name={activePeer.name} picture={activePeer.picture} size={38} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>{activePeer.name}</div>
              <div className="muted" style={{ fontSize: '0.75rem' }}>
                {shortAccountCode(activePeer.accountCode)}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onSendMoneyTo(activePeer)}
          >
            <Send size={14} />
            Enviar R$
          </button>
        </div>

        <div className="chat-thread">
          {thread.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '24px 8px' }} className="muted">
              Nenhuma conversa ou transferência com {activePeer.name} ainda.
            </div>
          ) : (
            thread.map((item) => (
              <div key={item.id} className={`chat-bubble ${item.direction}`}>
                {item.amountUnits ? (
                  <div style={{ fontWeight: 800, marginBottom: item.text ? 4 : 0 }}>
                    {item.direction === 'out' ? 'Você enviou ' : 'Você recebeu '}
                    {formatBrl(unitsToBrl(item.amountUnits, brlRate))}
                  </div>
                ) : null}
                {item.text ? <div>{item.text}</div> : null}
                <div style={{ fontSize: '0.7rem', opacity: 0.72, marginTop: 4 }}>
                  {formatDateTime(item.createdAt)}
                </div>
              </div>
            ))
          )}
        </div>

        {error && (
          <div className="alert alert-error" style={{ marginTop: 10 }}>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSendMsg} style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <input
            className="input"
            placeholder="Mandar um recado privado..."
            value={msgInput}
            onChange={(e) => setMsgInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={sendingMsg}>
            <Send size={17} />
          </button>
        </form>
      </div>
    );
  }

  return (
    <>
      <div className="card">
        <div className="section-title">Adicionar ou buscar pessoa</div>
        <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            placeholder="Nome ou Código da Conta do amigo"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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
            title="Ler QR Code do contato"
            onScan={async (val) => {
              setShowScanner(false);
              setQuery(val);
              const parsed = parseRecipientInput(val);
              if (parsed.pk) {
                setSearching(true);
                setError('');
                try {
                  const contact = await fetchContactProfile(parsed.pk);
                  if (contact.pk === identity.pk) {
                    setError('Esse código é o da sua própria conta.');
                  } else {
                    onSaveContact(contact);
                    setActivePeer(contact);
                    setQuery('');
                    setResults([]);
                  }
                } finally {
                  setSearching(false);
                }
              }
            }}
            onClose={() => setShowScanner(false)}
          />
        )}

        {error && (
          <div className="alert alert-warning" style={{ marginTop: 12 }}>
            <span>{error}</span>
          </div>
        )}

        {results.length > 0 && (
          <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {results.map((c) => (
              <div key={c.pk} className="contact-row" onClick={() => {
                onSaveContact(c);
                setActivePeer(c);
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Avatar name={c.name} picture={c.picture} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{c.name}</div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      {shortAccountCode(c.accountCode)}
                    </div>
                  </div>
                </div>
                <span className="btn btn-secondary btn-sm">
                  <UserPlus size={14} />
                  Abrir
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="section-title">
          <span>Contatos salvos</span>
          <span className="muted" style={{ fontWeight: 500, fontSize: '0.8rem' }}>
            {contacts.length}
          </span>
        </div>

        {contacts.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '18px 8px' }}>
            <MessageCircle size={28} color="#9ca3af" style={{ margin: '0 auto 8px' }} />
            <p className="muted" style={{ margin: 0 }}>
              Quando você buscar alguém ou receber uma transferência, o contato aparece aqui.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {contacts.map((c) => (
              <div key={c.pk} className="contact-row" onClick={() => setActivePeer(c)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Avatar name={c.name} picture={c.picture} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{c.name}</div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      {c.externalHandle || shortAccountCode(c.accountCode)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSendMoneyTo(c);
                  }}
                >
                  Transferir
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
