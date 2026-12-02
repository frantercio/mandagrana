import { Lock, Shield, Smartphone, Users, Wallet, X, Zap } from 'lucide-react';

interface GuideModalProps {
  onClose: () => void;
}

export function GuideModal({ onClose }: GuideModalProps) {
  const items = [
    {
      icon: Shield,
      title: '1. Sem banco e sem dono',
      text: 'Diferente dos aplicativos comuns, aqui não existe uma empresa controlando quem pode participar ou bloqueando sua conta. O sistema funciona numa rede aberta mantida por vários computadores espalhados pelo mundo.',
    },
    {
      icon: Lock,
      title: '2. Sua conta é só sua',
      text: 'Você não precisa mandar foto do RG nem CPF. Ao entrar, seu aparelho cria um Código da Conta (para receber) e um Código Secreto de Recuperação (que é a chave do seu cofre). Se você perder o Código Secreto, ninguém consegue recuperar por você — por isso, anote em lugar seguro!',
    },
    {
      icon: Zap,
      title: '3. Dinheiro na velocidade da luz',
      text: 'As transferências entre contas aqui acontecem em segundos e com taxa zero. E quando você quiser pagar alguém fora do app, o sistema manda o valor com custo de apenas alguns centavos, para qualquer lugar do mundo.',
    },
    {
      icon: Wallet,
      title: '4. Como colocar e tirar dinheiro',
      text: 'Para colocar saldo, basta pagar um QR Code usando um aplicativo parceiro simples (como Wallet of Satoshi, Bipa, Blink ou Alby). Para tirar seu dinheiro a qualquer hora, é só clicar em "Pagar QR" e mandar para sua carteira externa.',
    },
    {
      icon: Users,
      title: '5. Você leva seus contatos com você',
      text: 'Seu perfil e seus contatos não ficam presos em um único aplicativo. Com o mesmo Código Secreto, você consegue entrar em outros aplicativos compatíveis mantendo seu nome e suas conexões.',
    },
    {
      icon: Smartphone,
      title: '6. Dica de ouro de segurança',
      text: 'Use o saldo do app para os gastos do dia a dia (tipo dinheiro na carteira do bolso). Se juntar um valor alto que não quer arriscar perder se quebrar o celular, baixe uma Cópia de Segurança na aba Conta ou transfira para o seu cofre principal fora do aparelho.',
    },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Sem enrolação: como funciona</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          Tudo explicado em português claro, sem palavras difíceis:
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                style={{
                  display: 'flex',
                  gap: 12,
                  padding: 12,
                  borderRadius: 14,
                  background: 'var(--surface-muted)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="action-icon" style={{ flexShrink: 0, width: 38, height: 38 }}>
                  <Icon size={18} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', marginBottom: 3 }}>
                    {item.title}
                  </div>
                  <div className="muted" style={{ fontSize: '0.83rem', lineHeight: 1.45 }}>
                    {item.text}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <button type="button" className="btn btn-primary btn-full" onClick={onClose}>
          Entendi!
        </button>
      </div>
    </div>
  );
}
