import { createHash } from 'node:crypto';
import { createClerkClient } from '@clerk/backend';
import { isClerkAPIResponseError, TokenVerificationErrorReason } from '@clerk/backend/errors';
import { HttpError } from '../http/middleware.js';

export interface Identity {
  id: string;
  email: string;
}

export interface Auth {
  config: { mode: 'clerk'; publishableKey: string } | { mode: 'local' };
  verify(token: string): Promise<Identity | null>;
  localLogin?: (email: string) => string | undefined;
}

// Stable UUIDv8 for PostgreSQL and Storage. Never link an old account by email.
function accountId(subject: string) {
  const bytes = createHash('sha256').update(`klar:clerk:${subject}`).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex', 0, 16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function clerkAuth(publishableKey: string, secretKey: string, origins?: string): Auth {
  const key = /^pk_(test|live)_([A-Za-z0-9_-]+)$/.exec(publishableKey);
  const domain = key && Buffer.from(key[2], 'base64url').toString('utf8');
  if (!key || !domain || !/^[a-z0-9.-]+\$$/.test(domain) || !secretKey.startsWith(`sk_${key[1]}_`))
    throw new Error('Проверьте ключи одного приложения Clerk.');
  const issuer = `https://${domain.slice(0, -1)}`;
  const local = ['http://127.0.0.1:5173', 'http://localhost:5173'];
  const authorizedParties = origins?.trim() ? origins.split(',').map(s => s.trim()) : key[1] === 'test' ? local : [];
  if (!authorizedParties.length || authorizedParties.some(origin =>
    !(key[1] === 'test' && local.includes(origin)) &&
    (!origin.startsWith('https://') || URL.parse(origin)?.origin !== origin)))
    throw new Error('Укажите точные HTTPS origins клиента в CLERK_AUTHORIZED_PARTIES.');
  const client = createClerkClient({ publishableKey, secretKey, telemetry: { disabled: true } });
  return {
    config: { mode: 'clerk', publishableKey },
    async verify(token) {
      try {
        // Only forward the bearer token; never authenticate API calls via ambient cookies.
        const request = new Request(authorizedParties[0], { headers: { Authorization: `Bearer ${token}` } });
        const state = await client.authenticateRequest(request, { acceptsToken: 'session_token', issuer, authorizedParties });
        if (!state.isAuthenticated) {
          if (state.reason === TokenVerificationErrorReason.RemoteJWKFailedToLoad ||
              state.reason === TokenVerificationErrorReason.InvalidSecretKey || state.reason === 'unexpected-error')
            throw new Error();
          return null;
        }
        const { sessionId, userId } = state.toAuth();
        if (!sessionId || !userId || !/^user_[a-zA-Z0-9]+$/.test(userId)) return null;
        const user = await client.users.getUser(userId);
        const primary = user.primaryEmailAddress;
        if (user.id !== userId || user.banned || user.locked || user.deprovisioned ||
            !primary?.emailAddress || primary.verification?.status !== 'verified') return null;
        return { id: accountId(user.id), email: primary.emailAddress };
      } catch (error) {
        if (isClerkAPIResponseError(error) && error.status === 404) return null;
        throw new HttpError(503, 'Сервис входа временно недоступен. Повторите попытку.', 'auth_unavailable');
      }
    },
  };
}
