import crypto from 'node:crypto';

export const ADMIN_COOKIE_NAME = 'touan_admin_session';
const SESSION_TTL_SEC = 60 * 60 * 24 * 30; // 30日

function getConfiguredSecrets(): string[] {
  const candidates = [
    process.env.ADMIN_SECRET_KEY,
    process.env.ADMIN_PASSCODE,
  ];
  const unique = new Set<string>();
  for (const val of candidates) {
    const trimmed = val?.trim();
    if (trimmed) unique.add(trimmed);
  }
  return [...unique];
}

function getSigningSecret(): string {
  return process.env.ADMIN_SECRET_KEY?.trim() || process.env.ADMIN_PASSCODE?.trim() || '';
}

function safeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function isValidAdminSecret(input: string | null | undefined): boolean {
  if (!input) return false;
  const secrets = getConfiguredSecrets();
  if (secrets.length === 0) return false;
  return secrets.some((s) => safeEqual(input, s));
}

function signPayload(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function createAdminSessionToken(): string | null {
  const secret = getSigningSecret();
  if (!secret) return null;
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = `v1.${expiresAt}`;
  const sig = signPayload(payload, secret);
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const expiresAt = Number(parts[1]);
  if (!Number.isInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  const payload = `${parts[0]}.${parts[1]}`;
  const providedSig = parts[2];
  const secrets = getConfiguredSecrets();
  if (secrets.length === 0) return false;
  return secrets.some((secret) => safeEqual(providedSig, signPayload(payload, secret)));
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

export function isAdminRequest(req: Request): boolean {
  const sessionToken = readCookie(req, ADMIN_COOKIE_NAME);
  if (verifyAdminSessionToken(sessionToken)) return true;

  const headerPass = req.headers.get('x-admin-passcode') || req.headers.get('x-admin-key');
  if (isValidAdminSecret(headerPass)) return true;

  try {
    const url = new URL(req.url);
    const adminParam = url.searchParams.get('admin');
    if (isValidAdminSecret(adminParam)) return true;
  } catch {
    // 不正なURLは無視
  }
  return false;
}

export function getAdminCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_TTL_SEC,
  };
}

export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/';
  }
  if (raw.startsWith('/api/admin/session')) return '/';
  return raw;
}
