import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;
const NATIVE_TICKET_TTL_MS = 2 * 60 * 1000;
const MAX_DEVICE_FLOWS = 1000;

export interface GithubDeviceFlowEntry {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  intervalSeconds: number;
  nextPollAt: number;
}
const nativeTickets = new Map<string, { session: Omit<GithubSessionEntry, 'expiresAt'>; expiresAt: number }>();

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
  __oauthDeviceFlows?: Map<string, GithubDeviceFlowEntry>;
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

export function saveGithubSession(
  sessionId: string,
  data: { accessToken: string; login: string; avatarUrl: string; selectedRepo?: string | null }
): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    accessToken: data.accessToken,
    login: data.login,
    avatarUrl: data.avatarUrl,
    selectedRepo: data.selectedRepo ?? null,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getGithubSession(sessionId: string | undefined): GithubSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function setGithubSessionRepo(sessionId: string | undefined, repo: string): void {
  const entry = getGithubSession(sessionId);
  if (entry) {
    entry.selectedRepo = repo;
  }
}

export function deleteGithubSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function createGithubDeviceFlow(data: {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  intervalSeconds: number;
}): string {
  const now = Date.now();

  for (const [key, entry] of deviceFlows.entries()) {
    if (entry.expiresAt <= now) deviceFlows.delete(key);
  }

  while (deviceFlows.size >= MAX_DEVICE_FLOWS) {
    const oldestKey = deviceFlows.keys().next().value;
    if (!oldestKey) break;
    deviceFlows.delete(oldestKey);
  }

  const flowId = crypto.randomBytes(32).toString('hex');
  const intervalSeconds = Math.max(1, Math.min(60, Math.floor(data.intervalSeconds)));
  const expiresIn = Math.max(60, Math.min(1800, Math.floor(data.expiresIn)));

  deviceFlows.set(flowId, {
    deviceCode: data.deviceCode,
    userCode: data.userCode,
    verificationUri: data.verificationUri,
    expiresAt: now + expiresIn * 1000,
    intervalSeconds,
    nextPollAt: now + intervalSeconds * 1000,
  });

  return flowId;
}

export function getGithubDeviceFlow(flowId: string | undefined): GithubDeviceFlowEntry | null {
  if (!flowId) return null;
  const entry = deviceFlows.get(flowId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    deviceFlows.delete(flowId);
    return null;
  }
  return entry;
}

export function markGithubDeviceFlowPolled(
  flowId: string,
  now = Date.now()
): { allowed: boolean; retryAfter: number } | null {
  const entry = getGithubDeviceFlow(flowId);
  if (!entry) return null;

  if (now < entry.nextPollAt) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((entry.nextPollAt - now) / 1000)),
    };
  }

  entry.nextPollAt = now + entry.intervalSeconds * 1000;
  return { allowed: true, retryAfter: 0 };
}

export function slowDownGithubDeviceFlow(flowId: string): void {
  const entry = getGithubDeviceFlow(flowId);
  if (!entry) return;
  entry.intervalSeconds = Math.min(60, entry.intervalSeconds + 5);
  entry.nextPollAt = Date.now() + entry.intervalSeconds * 1000;
}

export function deleteGithubDeviceFlow(flowId: string | undefined): void {
  if (flowId) deviceFlows.delete(flowId);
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
