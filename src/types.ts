export interface UserProfile {
  name: string;
  about?: string;
  picture?: string;
  externalHandle?: string; // saved as lud16 under the hood
  pixKey?: string;
  acceptsPixExchange?: boolean;
}

export interface AccountIdentity {
  skHex: string;
  pk: string;
  accountCode: string; // npub under the hood
}

export interface Contact {
  pk: string;
  accountCode: string;
  name: string;
  picture?: string;
  externalHandle?: string;
  pixKey?: string;
  acceptsPixExchange?: boolean;
  addedAt: number;
}

export type TransactionType = 'received' | 'sent' | 'deposit' | 'withdrawal';
export type TransactionStatus = 'confirmed' | 'pending' | 'failed';

export interface TransactionRecord {
  id: string;
  type: TransactionType;
  status: TransactionStatus;
  amountUnits: number; // internal sat units
  amountBrlSnapshot: number;
  counterpartyPk?: string;
  counterpartyName?: string;
  memo?: string;
  createdAt: number;
  feeUnits?: number;
}

export interface PendingDeposit {
  quoteId: string;
  mintUrl: string;
  paymentCode: string;
  amountUnits: number;
  amountBrl: number;
  createdAt: number;
  expiresAt: number | null;
}

export interface PendingOutboundTransfer {
  id: string;
  token: string;
  amountUnits: number;
  recipientPk?: string;
  recipientName: string;
  createdAt: number;
}

export interface ChatEntry {
  id: string;
  peerPk: string;
  direction: 'in' | 'out';
  text: string;
  amountUnits?: number;
  amountBrl?: number;
  createdAt: number;
}

export interface TransferPayload {
  type: 'mandagrana.transfer.v1';
  transferId: string;
  amountUnits: number;
  brlHint?: number;
  memo?: string;
  token: string;
}

export interface ChatPayload {
  type: 'mandagrana.chat.v1';
  msgId: string;
  text: string;
}

export interface PixDepositRequestPayload {
  type: 'mandagrana.pix_deposit.v1';
  requestId: string;
  txid: string;
  amountBrl: number;
  amountUnits: number;
  pixKeyUsed: string;
}

export interface IncomingPixRequest {
  id: string;
  requestId: string;
  txid: string;
  senderPk: string;
  senderName: string;
  amountBrl: number;
  amountUnits: number;
  pixKeyUsed: string;
  createdAt: number;
  status: 'pending' | 'approved' | 'declined';
}

export interface AppNotificationItem {
  id: string;
  kind: 'money' | 'deposit' | 'chat' | 'info';
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  notifyMoney: boolean;
  notifyChat: boolean;
  showAmountInAlert: boolean;
}
