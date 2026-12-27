import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;
const NATIVE_TICKET_TTL_MS = 2 * 60 * 1000;
const MAX_DEVICE_FLOWS = 500;
const nativeTickets = new Map<string, { session: Omit<GithubSessionEntry, 'expiresAt'>; expiresAt: number }>();

interface DeviceFlowEntry {
  deviceCode: string;
  intervalSec: number;
  expiresAt: number;
}

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
  native: boolean;
}

export interface GithubSessionEntry {
  accessToken: string;
  login: string;
  avatarUrl: string;
  selectedRepo: string | null;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, GithubSessionEntry>;
  __oauthDeviceFlows?: Map<string, DeviceFlowEntry>;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map());
const sessions = (globalStore.__oauthSessions ??= new Map());
const deviceFlows = (globalStore.__oauthDeviceFlows ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin() ||
      originHeader === 'capacitor://localhost' ||
      originHeader === 'https://localhost' ||
      originHeader === 'http://localhost' ||
      originHeader === 'http://localhost:5173';
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(native = false): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
    native,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  allowNativeWithoutCookie = false
): boolean {
  if (!incomingState) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return false;
  if (entry.native && allowNativeWithoutCookie && !cookieNonce) return true;
  if (!cookieNonce) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}


export function isNativeOAuthState(state: string | undefined): boolean {
  if (!state) return false;
  const entry = pendingStates.get(state);
  return Boolean(entry && entry.native && entry.expiresAt > Date.now());
}

export function createNativeOAuthTicket(data: {
  accessToken: string;
  login: string;
  avatarUrl: string;
}): string {
  const now = Date.now();
  for (const [key, entry] of nativeTickets.entries()) {
    if (entry.expiresAt <= now) nativeTickets.delete(key);
  }
  const ticket = crypto.randomBytes(32).toString('hex');
  nativeTickets.set(ticket, {
    session: { ...data, selectedRepo: null },
    expiresAt: now + NATIVE_TICKET_TTL_MS,
  });
  return ticket;
}

export function consumeNativeOAuthTicket(ticket: string | undefined): Omit<GithubSessionEntry, 'expiresAt'> | null {
  if (!ticket) return null;
  const entry = nativeTickets.get(ticket);
  if (!entry) return null;
  nativeTickets.delete(ticket);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.session;
}

export function createDeviceFlow(deviceCode: string, expiresInSec: number, intervalSec: number): string {
  const now = Date.now();
  for (const [key, entry] of deviceFlows.entries()) {
    if (entry.expiresAt <= now) deviceFlows.delete(key);
  }
  while (deviceFlows.size >= MAX_DEVICE_FLOWS) {
    const oldestKey = deviceFlows.keys().next().value;
    if (!oldestKey) break;
    deviceFlows.delete(oldestKey);
  }
  const flowId = crypto.randomBytes(24).toString('hex');
  const ttlMs = Math.max(60, Math.min(1800, Number(expiresInSec) || 900)) * 1000;
  deviceFlows.set(flowId, {
    deviceCode,
    intervalSec: Math.max(5, Math.min(30, Number(intervalSec) || 5)),
    expiresAt: now + ttlMs,
  });
  return flowId;
}

export function getDeviceFlow(flowId: string | undefined): DeviceFlowEntry | null {
  if (!flowId) return null;
  const entry = deviceFlows.get(flowId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    deviceFlows.delete(flowId);
    return null;
  }
  return entry;
}

export function updateDeviceFlowInterval(flowId: string, intervalSec: number): void {
  const entry = deviceFlows.get(flowId);
  if (entry) {
    entry.intervalSec = Math.max(5, Math.min(60, intervalSec));
  }
}

export function deleteDeviceFlow(flowId: string | undefined): void {
  if (flowId) deviceFlows.delete(flowId);
}

let cachedEphemeralSecret: Buffer | null = null;

function getSessionEncryptionKey(): Buffer {
  const secret = (process.env['SESSION_SECRET'] || process.env['GITHUB_CLIENT_SECRET'] || '').trim();
  if (secret) {
    return crypto.createHash('sha256').update(`naf-session-v1:${secret}`, 'utf8').digest();
  }
  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = crypto.randomBytes(32);
  }
  return cachedEphemeralSecret;
}

export function sealGithubSessionToken(entry: GithubSessionEntry): string {
  const key = getSessionEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload = JSON.stringify({
    t: entry.accessToken,
    l: entry.login,
    a: entry.avatarUrl,
    r: entry.selectedRepo,
    e: entry.expiresAt,
  });
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealGithubSessionToken(token: string | undefined): GithubSessionEntry | null {
  if (!token || !token.startsWith('v1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getSessionEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(json) as { t?: unknown; l?: unknown; a?: unknown; r?: unknown; e?: unknown };
    if (typeof parsed.t !== 'string' || typeof parsed.l !== 'string' || typeof parsed.e !== 'number') {
      return null;
    }
    if (parsed.e <= Date.now()) return null;
    return {
      accessToken: parsed.t,
      login: parsed.l,
      avatarUrl: typeof parsed.a === 'string' ? parsed.a : '',
      selectedRepo: typeof parsed.r === 'string' ? parsed.r : null,
      expiresAt: parsed.e,
    };
  } catch {
    return null;
  }
}

export function saveGithubSession(
  sessionId: string,
  data: { accessToken: string; login: string; avatarUrl: string; selectedRepo?: string | null }
): string {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const entry: GithubSessionEntry = {
    accessToken: data.accessToken,
    login: data.login,
    avatarUrl: data.avatarUrl,
    selectedRepo: data.selectedRepo ?? null,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(sessionId, entry);
  return sealGithubSessionToken(entry);
}

export function getGithubSession(sessionId: string | undefined): GithubSessionEntry | null {
  if (!sessionId) return null;
  const cached = sessions.get(sessionId);
  if (cached) {
    if (cached.expiresAt <= Date.now()) {
      sessions.delete(sessionId);
      return null;
    }
    return cached;
  }
  // Recover statelessly after Render restarts/redeploys/spin-downs
  const recovered = unsealGithubSessionToken(sessionId);
  if (recovered) {
    sessions.set(sessionId, recovered);
    return recovered;
  }
  return null;
}

export function setGithubSessionRepo(sessionId: string | undefined, repo: string): string | null {
  const entry = getGithubSession(sessionId);
  if (entry) {
    entry.selectedRepo = repo;
    return sealGithubSessionToken(entry);
  }
  return null;
}

export function deleteGithubSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'GitHub connected successfully. This window will close automatically.'
    : 'GitHub connection failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>GitHub Connection</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
