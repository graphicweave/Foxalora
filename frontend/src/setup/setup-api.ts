import type { TFunction } from 'i18next';

/** First-run setup wizard API (/api/v1/setup). Every call carries the install's one-time setup token. */
export type CheckStatus = 'ok' | 'warn' | 'fail';
export interface SetupCheck { id: string; label: string; status: CheckStatus; detail: string }
export interface ServerSettings {
  imapHost: string; imapPort: number; imapTls: 'tls' | 'starttls';
  smtpHost: string; smtpPort: number; smtpTls: 'tls' | 'starttls';
  allowPrivate: boolean; savesSent: boolean;
}
export interface ProbeResult { ok: boolean; reason?: string }
export interface TestResult { imap: ProbeResult; smtp: ProbeResult; loginTested: boolean }

export class SetupError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(token: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1/setup${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'mintmail',
      'X-Setup-Token': token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json())?.error?.message ?? msg; } catch { /* not JSON */ }
    throw new SetupError(res.status, msg);
  }
  return res.json();
}

export const setupApi = {
  checks: (token: string) => call<{ site: string; checks: SetupCheck[] }>(token, 'GET', '/checks'),
  testServer: (token: string, server: ServerSettings, mailbox?: { email: string; password: string }) =>
    call<TestResult>(token, 'POST', '/test-server', { server, mailbox }),
  complete: (token: string, input: { organisation: string; admin: { email: string; password: string }; server: ServerSettings; domains: string[] }) =>
    call<{ done: true }>(token, 'POST', '/complete', input),
};

/** Plain-language explanation of a connection test failure token, via the setup namespace's explain.* keys. */
export function explainReason(t: TFunction<'setup'>, reason = ''): string {
  const rules: [RegExp, string][] = [
    [/^SSRF_BLOCKED$/, 'explain.ssrfBlocked'],
    [/^(ENOTFOUND|EAI_AGAIN|ENODATA|EDNS)$/, 'explain.dns'],
    [/^ECONNREFUSED$/, 'explain.refused'],
    [/^(ETIMEDOUT|CONNECT_TIMEOUT|EHOSTUNREACH|ENETUNREACH|ESOCKET|ECONNRESET)$/, 'explain.timeout'],
    [/^CERT_HAS_EXPIRED$/, 'explain.certExpired'],
    [/SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/, 'explain.certUntrusted'],
    [/ALTNAME|HOSTNAME/, 'explain.certAltname'],
    [/^ETLS$/, 'explain.noStarttls'],
    [/^(EPROTO|ERR_SSL)/, 'explain.handshake'],
    [/^imap_auth|^smtp_auth|^EAUTH$/, 'explain.auth'],
  ];
  const hit = rules.find(([re]) => re.test(reason));
  return hit ? t(hit[1]) : t('explain.couldNotConnect', { reason: reason || t('explain.unknownError') });
}
