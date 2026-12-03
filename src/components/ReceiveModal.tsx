import { useState } from 'react';
import { Camera, Check, Copy, Share2, Wallet, X } from 'lucide-react';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../lib/currency';
import { requestPaymentCodeForHandle } from '../lib/lnurl';
import { claimDigitalMoney } from '../lib/wallet';
import type { AccountIdentity, UserProfile } from '../types';
import { QrCodeBox } from './QrCodeBox';
import { QrScannerModal } from './QrScannerModal';

interface ReceiveModalProps {
  identity: AccountIdentity;
  profile: UserProfile;
  brlRate: number;
  onClose: () => void;
  onClaimedRaw: (units: number, brl: number) => void;
}

export function ReceiveModal({
  identity,
  profile,
  brlRate,
  onClose,
  onClaimedRaw,
}: ReceiveModalProps) {
  const [tab, setTab] = useState<'link' | 'external' | 'redeem'>('link');
  const [amountInput, setAmountInput] = useState('');
  const [memo, setMemo] = useState('');
  const [copied, setCopied] = useState(false);

  // External handle QR
  const [extCode, setExtCode] = useState('');
  const [extLoading, setExtLoading] = useState(false);
  const [extError, setExtError] = useState('');

  // Redeem raw code
  const [rawCode, setRawCode] = useState('');
  const [redeemLoading, setRedeemLoading] = useState(false);
  const [redeemMsg, setRedeemMsg] = useState('');
  const [redeemError, setRedeemError] = useState('');
  const [showScanner, setShowScanner] = useState(false);

  const parsedBrl = parseBrlInput(amountInput);

  const shareLink = (() => {
    const base = `${window.location.origin}${window.location.pathname}`;
    const params = new URLSearchParams();
    params.set('para', identity.accountCode);
    if (parsedBrl > 0) params.set('valor', parsedBrl.toFixed(2));
    if (memo.trim()) params.set('msg', memo.trim());
    return `${base}?${params.toString()}`;
  })();

  function copyValue(val: string) {
    navigator.clipboard.writeText(val);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function shareCob() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Cobrança MandaGrana',
          text:
            parsedBrl > 0
              ? `Pague ${formatBrl(parsedBrl)} para ${profile.name} pelo MandaGrana:`
              : `Envie dinheiro para ${profile.name} pelo MandaGrana:`,
          url: shareLink,
        });
        return;
      } catch {
        // user cancelled or unsupported
      }
    }
    copyValue(shareLink);
  }

  async function generateExternalQr(e: React.FormEvent) {
    e.preventDefault();
    if (!profile.externalHandle) return;
    const brl = parseBrlInput(amountInput);
    if (brl <= 0) {
      setExtError('Digite um valor em reais para gerar o QR Code.');
      return;
    }
    setExtError('');
    setExtLoading(true);
    try {
      const units = brlToUnits(brl, brlRate);
      const code = await requestPaymentCodeForHandle(profile.externalHandle, units, memo.trim());
      setExtCode(code);
    } catch (err) {
      setExtError(err instanceof Error ? err.message : 'Erro ao gerar cobrança externa.');
    } finally {
      setExtLoading(false);
    }
  }

  async function handleRedeem(e: React.FormEvent) {
    e.preventDefault();
    if (!rawCode.trim()) {
      setRedeemError('Cole o código de dinheiro que você recebeu.');
      return;
    }
    setRedeemError('');
    setRedeemMsg('');
    setRedeemLoading(true);
    try {
      const res = await claimDigitalMoney(rawCode);
      const brl = unitsToBrl(res.units, brlRate);
      setRedeemMsg(`Sucesso! ${formatBrl(brl)} foi adicionado ao seu saldo.`);
      setRawCode('');
      onClaimedRaw(res.units, brl);
    } catch (err) {
      setRedeemError(
        err instanceof Error
          ? err.message
          : 'Não foi possível resgatar esse código. Talvez já tenha sido usado.',
      );
    } finally {
      setRedeemLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Cobrar ou Receber</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="tabs-pill">
          <button
            type="button"
            className={`tab-pill-btn ${tab === 'link' ? 'active' : ''}`}
            onClick={() => setTab('link')}
          >
            Link / QR
          </button>
          <button
            type="button"
            className={`tab-pill-btn ${tab === 'external' ? 'active' : ''}`}
            onClick={() => setTab('external')}
          >
            App externo
          </button>
          <button
            type="button"
            className={`tab-pill-btn ${tab === 'redeem' ? 'active' : ''}`}
            onClick={() => setTab('redeem')}
          >
            Resgatar código
          </button>
        </div>

        {tab === 'link' && (
          <div>
            <p className="muted" style={{ marginTop: 0 }}>
              Mostre este QR Code ou mande o link no WhatsApp para alguém te pagar pelo MandaGrana.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="field" style={{ marginBottom: 8 }}>
                <label htmlFor="rec-val">Valor (opcional)</label>
                <input
                  id="rec-val"
                  className="input"
                  inputMode="decimal"
                  placeholder="Ex: 25,00"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 8 }}>
                <label htmlFor="rec-msg">Descrição (opcional)</label>
                <input
                  id="rec-msg"
                  className="input"
                  placeholder="Ex: Almoço"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                />
              </div>
            </div>

            <div className="qr-wrap">
              <QrCodeBox value={shareLink} size={200} />
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                {profile.name}
                {parsedBrl > 0 ? ` • ${formatBrl(parsedBrl)}` : ''}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => copyValue(identity.accountCode)}
              >
                {copied ? <Check size={17} /> : <Copy size={17} />}
                {copied ? 'Copiado!' : 'Copiar código'}
              </button>
              <button type="button" className="btn btn-primary" onClick={shareCob}>
                <Share2 size={17} />
                Enviar cobrança
              </button>
            </div>
          </div>
        )}

        {tab === 'external' && (
          <div>
            {!profile.externalHandle ? (
              <div className="alert alert-warning">
                <Wallet size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Você ainda não cadastrou um endereço de carteira externa. Vá em{' '}
                  <strong>Conta</strong> para adicionar (ex: seunome@walletofsatoshi.com) se quiser receber direto fora do app.
                </span>
              </div>
            ) : (
              <form onSubmit={generateExternalQr}>
                <p className="muted" style={{ marginTop: 0 }}>
                  Gere um QR Code para qualquer aplicativo parceiro pagar direto na sua conta{' '}
                  <strong>{profile.externalHandle}</strong>.
                </p>
                <div className="field">
                  <label htmlFor="ext-rec-val">Valor da cobrança (R$)</label>
                  <input
                    id="ext-rec-val"
                    className="input input-big"
                    inputMode="decimal"
                    placeholder="20,00"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                  />
                </div>
                {extError && (
                  <div className="alert alert-error" style={{ marginBottom: 12 }}>
                    <span>{extError}</span>
                  </div>
                )}
                <button type="submit" className="btn btn-primary btn-full" disabled={extLoading}>
                  {extLoading ? 'Gerando QR Code...' : 'Gerar QR de cobrança'}
                </button>
                {extCode && (
                  <div className="qr-wrap" style={{ marginTop: 14 }}>
                    <QrCodeBox value={extCode} size={200} />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => copyValue(extCode)}
                    >
                      <Copy size={15} />
                      {copied ? 'Copiado!' : 'Copiar código'}
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>
        )}

        {tab === 'redeem' && (
          <form onSubmit={handleRedeem}>
            <p className="muted" style={{ marginTop: 0 }}>
              Se alguém te mandou um vale-dinheiro por mensagem (WhatsApp, SMS ou e-mail), cole aqui para colocar no seu saldo.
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
                <label htmlFor="raw-token" style={{ marginBottom: 0 }}>
                  Código recebido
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
                id="raw-token"
                className="textarea"
                rows={4}
                placeholder="Cole aqui o código que você recebeu..."
                value={rawCode}
                onChange={(e) => setRawCode(e.target.value)}
              />
            </div>
            {redeemError && (
              <div className="alert alert-error" style={{ marginBottom: 12 }}>
                <span>{redeemError}</span>
              </div>
            )}
            {redeemMsg && (
              <div className="alert alert-success" style={{ marginBottom: 12 }}>
                <span>{redeemMsg}</span>
              </div>
            )}
            <button type="submit" className="btn btn-primary btn-full" disabled={redeemLoading}>
              {redeemLoading ? 'Conferindo código...' : 'Colocar no meu saldo'}
            </button>
          </form>
        )}

        {showScanner && (
          <QrScannerModal
            title="Ler vale-dinheiro"
            onScan={(val) => {
              setShowScanner(false);
              setRawCode(val);
              setRedeemError('');
            }}
            onClose={() => setShowScanner(false)}
          />
        )}
      </div>
    </div>
  );
}
