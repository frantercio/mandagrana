import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AppNotificationItem, NotificationSettings } from '../types';
import { lsGet, lsSet, STORAGE_KEYS } from './storage';

const ANDROID_CHANNEL_ID = 'mandagrana_money';
let channelReady = false;
let notifSeq = Math.floor(Date.now() % 1_000_000);

const DEFAULT_SETTINGS: NotificationSettings = {
  enabled: true,
  notifyMoney: true,
  notifyChat: true,
  showAmountInAlert: true,
};

export function getNotificationSettings(): NotificationSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...lsGet<Partial<NotificationSettings>>(STORAGE_KEYS.notificationSettings, {}),
  };
}

export function saveNotificationSettings(next: NotificationSettings): void {
  lsSet(STORAGE_KEYS.notificationSettings, next);
}

export function getNotificationHistory(): AppNotificationItem[] {
  return lsGet<AppNotificationItem[]>(STORAGE_KEYS.notifications, []);
}

export function saveNotificationHistory(items: AppNotificationItem[]): void {
  lsSet(STORAGE_KEYS.notifications, items.slice(0, 60));
}

export function markAllNotificationsRead(): AppNotificationItem[] {
  const next = getNotificationHistory().map((item) => ({ ...item, read: true }));
  saveNotificationHistory(next);
  return next;
}

export function clearNotificationHistory(): AppNotificationItem[] {
  saveNotificationHistory([]);
  return [];
}

async function ensureAndroidChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform() || channelReady) return;
  try {
    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'Pagamentos e Avisos',
      description: 'Avisos automáticos quando cair dinheiro, depósito ou recado',
      importance: 4,
      visibility: 0,
      vibration: true,
    });
    channelReady = true;
  } catch {
    // ignore on unsupported OS versions
  }
}

export async function getNotificationPermissionState(): Promise<
  'granted' | 'denied' | 'prompt' | 'unsupported'
> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await LocalNotifications.checkPermissions();
      if (res.display === 'granted') return 'granted';
      if (res.display === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

export async function requestNotificationPermission(): Promise<
  'granted' | 'denied' | 'unsupported'
> {
  if (Capacitor.isNativePlatform()) {
    try {
      await ensureAndroidChannel();
      const res = await LocalNotifications.requestPermissions();
      return res.display === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const res = await Notification.requestPermission();
    return res === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

function playSoftChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
    setTimeout(() => void ctx.close().catch(() => undefined), 400);
  } catch {
    // ignore audio autoplay restrictions
  }
}

export async function dispatchAutoNotification(input: {
  id?: string;
  kind: 'money' | 'deposit' | 'chat' | 'info';
  title: string;
  body: string;
  privateBody?: string;
}): Promise<AppNotificationItem[]> {
  const settings = getNotificationSettings();
  const item: AppNotificationItem = {
    id: input.id || `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind,
    title: input.title,
    body: input.body,
    createdAt: Date.now(),
    read: false,
  };

  const prev = getNotificationHistory();
  const next = prev.some((x) => x.id === item.id) ? prev : [item, ...prev].slice(0, 60);
  saveNotificationHistory(next);

  if (!settings.enabled) return next;
  if ((input.kind === 'money' || input.kind === 'deposit') && !settings.notifyMoney) return next;
  if (input.kind === 'chat' && !settings.notifyChat) return next;

  const osBody =
    !settings.showAmountInAlert && input.privateBody ? input.privateBody : input.body;

  playSoftChime();
  try {
    navigator.vibrate?.([90, 50, 120]);
  } catch {
    // ignore
  }

  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await getNotificationPermissionState();
      if (perm === 'granted') {
        await ensureAndroidChannel();
        notifSeq = (notifSeq + 1) % 2_000_000_000;
        await LocalNotifications.schedule({
          notifications: [
            {
              id: notifSeq,
              title: input.title,
              body: osBody,
              channelId: ANDROID_CHANNEL_ID,
              schedule: { at: new Date(Date.now() + 80) },
            },
          ],
        });
      }
    } catch {
      // ignore native schedule errors
    }
    return next;
  }

  // Browser / PWA system notification
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      if (navigator.serviceWorker) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.showNotification) {
          await reg.showNotification(input.title, {
            body: osBody,
            icon: '/icon-192.png',
            badge: '/icon-192.png',
          });
          return next;
        }
      }
      new Notification(input.title, { body: osBody, icon: '/icon-192.png' });
    }
  } catch {
    // ignore browser notification errors
  }

  return next;
}
