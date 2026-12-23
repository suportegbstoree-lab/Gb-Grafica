import { CORPORATE_DOMAIN } from '../lib/corporateStaff.js';

export function purelymailConfiguration() {
  const domain = (process.env.PURELYMAIL_DOMAIN || CORPORATE_DOMAIN).trim().toLowerCase();
  const token = process.env.PURELYMAIL_API_KEY?.trim() || '';
  return { domain, token, enabled: Boolean(token && domain === CORPORATE_DOMAIN) };
}

export class PurelymailError extends Error {
  constructor(public readonly uncertain: boolean) {
    super(uncertain ? 'O Purelymail não confirmou a criação. Confira o endereço no painel do provedor antes de continuar.' : 'O Purelymail recusou a criação. Confira a chave, o domínio, a senha e se a caixa já existe.');
  }
}

/** Only one fixed upstream; never log raw provider bodies, credentials or headers. */
export async function createPurelymailMailbox(token: string, domain: string, localPart: string, password: string, fetcher: typeof fetch = fetch) {
  let response: Response;
  try {
    response = await fetcher('https://purelymail.com/api/v0/createUser', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { 'Content-Type': 'application/json', 'Purelymail-Api-Token': token },
      body: JSON.stringify({ userName: localPart, domainName: domain, password, enablePasswordReset: false, sendWelcomeEmail: false }),
    });
  } catch { throw new PurelymailError(true); }
  const body = await response.json().catch(() => null);
  if (response.ok && body && !body.error && body.result && typeof body.result === 'object' && !Array.isArray(body.result)) return;
  // A transport/server failure or malformed success can have created an account.
  // Never retry automatically or treat an existing mailbox as ours.
  const explicitRejection = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
  const envelopeRejection = response.ok && typeof body?.error?.code === 'string' && !Object.hasOwn(body, 'result');
  throw new PurelymailError(!(explicitRejection || envelopeRejection));
}
