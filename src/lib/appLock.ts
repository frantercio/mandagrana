import { Capacitor } from '@capacitor/core';
import {
  AndroidBiometryStrength,
  BiometricAuth,
  BiometryType,
} from '@aparajita/capacitor-biometric-auth';
import { lsGet, lsSet, STORAGE_KEYS } from './storage';

export interface AppLockConfig {
  enabled: boolean;
  pinSalt: string;
  pinHash: string;
  biometryEnabled: boolean;
  webCredentialId?: string;
  autoLockSeconds?: number; // 0 = immediate, 45 = default, 180 = 3m, 300 = 5m, -1 = only on launch
  requireAuthForActions?: boolean; // default true when lock enabled
}

interface LockAttemptsState {
  failedCount: number;
  lockUntil: number;
}

export interface BiometryCapability {
  supported: boolean;
  isNative: boolean;
  hasFingerprint: boolean;
  hasFace: boolean;
  label: string;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function hashPin(pin: string, saltB64: string): Promise<string> {
  const salt = b64ToBytes(saltB64);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 150_000,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  return bytesToB64(new Uint8Array(bits));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getAppLockConfig(): AppLockConfig | null {
  const cfg = lsGet<AppLockConfig | null>(STORAGE_KEYS.appLock, null);
  if (!cfg || !cfg.enabled || !cfg.pinSalt || !cfg.pinHash) return null;
  return cfg;
}

export function disableAppLock(): void {
  lsSet(STORAGE_KEYS.appLock, null);
  lsSet(STORAGE_KEYS.appLockAttempts, { failedCount: 0, lockUntil: 0 });
}

export async function getBiometryCapability(): Promise<BiometryCapability> {
  if (Capacitor.isNativePlatform()) {
    try {
      const info = await BiometricAuth.checkBiometry();
      const types = info.biometryTypes ?? [];
      const hasFingerprint =
        types.includes(BiometryType.fingerprintAuthentication) ||
        types.includes(BiometryType.touchId);
      const hasFace =
        types.includes(BiometryType.faceAuthentication) ||
        types.includes(BiometryType.faceId) ||
        types.includes(BiometryType.irisAuthentication);

      const supported = Boolean(info.isAvailable || info.deviceIsSecure);
      let label = 'Dedo, rosto ou senha do aparelho';
      if (hasFingerprint && hasFace) label = 'Dedo ou rosto';
      else if (hasFingerprint) label = 'Impressão digital';
      else if (hasFace) label = 'Reconhecimento facial';

      return { supported, isNative: true, hasFingerprint, hasFace, label };
    } catch {
      return {
        supported: false,
        isNative: true,
        hasFingerprint: false,
        hasFace: false,
        label: '',
      };
    }
  }

  // Web / PWA platform biometry check
  try {
    if (
      typeof window !== 'undefined' &&
      window.isSecureContext &&
      typeof PublicKeyCredential !== 'undefined' &&
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
    ) {
      const available =
        await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      return {
        supported: available,
        isNative: false,
        hasFingerprint: available,
        hasFace: available,
        label: 'Digital ou rosto do aparelho',
      };
    }
  } catch {
    // ignore
  }

  return {
    supported: false,
    isNative: false,
    hasFingerprint: false,
    hasFace: false,
    label: '',
  };
}

async function enrollWebBiometry(userLabel: string): Promise<string | undefined> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !navigator.credentials?.create
  ) {
    return undefined;
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'MandaGrana' },
      user: {
        id: userId,
        name: userLabel || 'usuario',
        displayName: userLabel || 'Usuário MandaGrana',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'discouraged',
      },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!cred) return undefined;
  return bytesToB64(new Uint8Array(cred.rawId));
}

export async function savePinAndBiometryLock(
  pin: string,
  enableBiometry: boolean,
  userLabel: string,
): Promise<AppLockConfig> {
  if (!/^\d{4}$/.test(pin)) {
    throw new Error('O PIN precisa ter 4 números.');
  }

  let webCredentialId: string | undefined;
  let finalBiometry = enableBiometry;

  if (enableBiometry) {
    if (Capacitor.isNativePlatform()) {
      // Verify biometric once while enabling so user confirms finger/face works
      await BiometricAuth.authenticate({
        reason: 'Confirme sua digital ou rosto para ativar a entrada rápida',
        cancelTitle: 'Cancelar',
        allowDeviceCredential: true,
        androidTitle: 'Ativar Biometria no MandaGrana',
        androidSubtitle: 'Use seu dedo, rosto ou senha do aparelho',
        androidBiometryStrength: AndroidBiometryStrength.weak,
        androidConfirmationRequired: false,
      });
    } else {
      try {
        webCredentialId = await enrollWebBiometry(userLabel);
        if (!webCredentialId) finalBiometry = false;
      } catch {
        finalBiometry = false;
      }
    }
  }

  const prev = getAppLockConfig();
  const salt = bytesToB64(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPin(pin, salt);
  const cfg: AppLockConfig = {
    enabled: true,
    pinSalt: salt,
    pinHash: hash,
    biometryEnabled: finalBiometry,
    webCredentialId,
    autoLockSeconds: prev?.autoLockSeconds ?? 45,
    requireAuthForActions: prev?.requireAuthForActions ?? true,
  };
  lsSet(STORAGE_KEYS.appLock, cfg);
  lsSet(STORAGE_KEYS.appLockAttempts, { failedCount: 0, lockUntil: 0 });
  return cfg;
}

export function updateLockPreferences(prefs: {
  autoLockSeconds?: number;
  requireAuthForActions?: boolean;
}): AppLockConfig | null {
  const cfg = getAppLockConfig();
  if (!cfg) return null;
  const next: AppLockConfig = {
    ...cfg,
    ...(prefs.autoLockSeconds !== undefined ? { autoLockSeconds: prefs.autoLockSeconds } : {}),
    ...(prefs.requireAuthForActions !== undefined
      ? { requireAuthForActions: prefs.requireAuthForActions }
      : {}),
  };
  lsSet(STORAGE_KEYS.appLock, next);
  return next;
}

export function getAutoLockSeconds(): number {
  const cfg = getAppLockConfig();
  if (!cfg) return -1;
  return typeof cfg.autoLockSeconds === 'number' ? cfg.autoLockSeconds : 45;
}

export function shouldConfirmSensitiveAction(): boolean {
  const cfg = getAppLockConfig();
  if (!cfg) return false;
  return cfg.requireAuthForActions !== false;
}

export async function toggleBiometryOnExistingLock(
  enable: boolean,
  userLabel: string,
): Promise<AppLockConfig> {
  const cfg = getAppLockConfig();
  if (!cfg) throw new Error('Ative primeiro um PIN de 4 números.');

  let webCredentialId = cfg.webCredentialId;
  if (enable) {
    if (Capacitor.isNativePlatform()) {
      await BiometricAuth.authenticate({
        reason: 'Confirme sua digital ou rosto para ativar a entrada rápida',
        cancelTitle: 'Cancelar',
        allowDeviceCredential: true,
        androidTitle: 'Ativar Biometria no MandaGrana',
        androidSubtitle: 'Use seu dedo, rosto ou senha do aparelho',
        androidBiometryStrength: AndroidBiometryStrength.weak,
        androidConfirmationRequired: false,
      });
    } else {
      webCredentialId = await enrollWebBiometry(userLabel);
      if (!webCredentialId) {
        throw new Error('Seu navegador não permitiu ativar a biometria agora.');
      }
    }
  }

  const next: AppLockConfig = {
    ...cfg,
    biometryEnabled: enable,
    webCredentialId: enable ? webCredentialId : undefined,
  };
  lsSet(STORAGE_KEYS.appLock, next);
  return next;
}

export function getPinLockoutRemainingSeconds(): number {
  const st = lsGet<LockAttemptsState>(STORAGE_KEYS.appLockAttempts, {
    failedCount: 0,
    lockUntil: 0,
  });
  const diff = st.lockUntil - Date.now();
  return diff > 0 ? Math.ceil(diff / 1000) : 0;
}

export async function verifyPin(pin: string): Promise<{ ok: boolean; waitSeconds: number }> {
  const wait = getPinLockoutRemainingSeconds();
  if (wait > 0) return { ok: false, waitSeconds: wait };

  const cfg = getAppLockConfig();
  if (!cfg) return { ok: true, waitSeconds: 0 };

  const candidate = await hashPin(pin, cfg.pinSalt);
  if (constantTimeEqual(candidate, cfg.pinHash)) {
    lsSet(STORAGE_KEYS.appLockAttempts, { failedCount: 0, lockUntil: 0 });
    return { ok: true, waitSeconds: 0 };
  }

  const prev = lsGet<LockAttemptsState>(STORAGE_KEYS.appLockAttempts, {
    failedCount: 0,
    lockUntil: 0,
  });
  const failedCount = prev.failedCount + 1;
  const lockUntil = failedCount >= 5 ? Date.now() + 30_000 : 0;
  lsSet(STORAGE_KEYS.appLockAttempts, {
    failedCount: failedCount >= 5 ? 0 : failedCount,
    lockUntil,
  });
  return { ok: false, waitSeconds: lockUntil > 0 ? 30 : 0 };
}

export async function authenticateWithBiometry(): Promise<boolean> {
  const cfg = getAppLockConfig();
  if (!cfg?.biometryEnabled) return false;

  if (Capacitor.isNativePlatform()) {
    await BiometricAuth.authenticate({
      reason: 'Use seu dedo ou rosto para entrar no MandaGrana',
      cancelTitle: 'Usar PIN',
      allowDeviceCredential: true,
      androidTitle: 'Entrar no MandaGrana',
      androidSubtitle: 'Confirme com sua digital, rosto ou senha do aparelho',
      androidBiometryStrength: AndroidBiometryStrength.weak,
      androidConfirmationRequired: false,
    });
    return true;
  }

  if (cfg.webCredentialId && window.isSecureContext && navigator.credentials?.get) {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [
          {
            type: 'public-key',
            id: b64ToBytes(cfg.webCredentialId) as unknown as BufferSource,
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return Boolean(assertion);
  }

  return false;
}
