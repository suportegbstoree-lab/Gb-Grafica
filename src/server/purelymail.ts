import { CORPORATE_DOMAIN } from '../lib/corporateStaff.js';

export function purelymailConfiguration() {
  const domain = (process.env.PURELYMAIL_DOMAIN || CORPORATE_DOMAIN).trim().toLowerCase();
  const token = process.env.PURELYMAIL_API_KEY?.trim() || '';
  return { domain, token, enabled: Boolean(token && domain === CORPORATE_DOMAIN) };
}

type Endpoint = 'createUser' | 'getUser' | 'listUser' | 'listDomains' | 'deleteUser';
type JsonObject = Record<string, unknown>;
const object = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);

export class PurelymailError extends Error {
  constructor(public readonly uncertain: boolean, detail?: { endpoint: Endpoint; status?: number; code?: string }) {
    const prefix = uncertain ? 'O Purelymail não confirmou a operação.' : 'O Purelymail recusou a operação.';
    const diagnostic = detail ? ` [${detail.endpoint}${detail.status ? `, HTTP ${detail.status}` : ''}${detail.code ? `, código ${detail.code}` : ''}]` : '';
    super(prefix + diagnostic + (detail?.code === 'invalidToken' ? ' Confira PURELYMAIL_API_KEY no ambiente do backend e faça novo deploy.' :
      uncertain ? ' Verifique o provedor antes de repetir a criação.' :
      detail?.code === 'invalidUserName' ? ' O provedor recusou o nome de usuário da caixa. Confira as regras do domínio e a disponibilidade do endereço corporativo.' :
      detail?.code === 'invalidPassword' ? ' O provedor recusou a senha da caixa. Confira os requisitos da senha.' :
      ' Confira a chave, domínio, senha e disponibilidade do endereço.'));
  }
}

function safeCode(value: unknown, secrets: string[]) {
  if (typeof value !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value) ||
      secrets.some(secret => secret && value.toLowerCase().includes(secret.toLowerCase()))) return undefined;
  return value;
}

/** Fixed upstream, bounded requests; expose only endpoint/status/sanitized code, never raw response, credentials or headers. */
async function requestPurelymail(token: string, endpoint: Endpoint, payload: JsonObject, fetcher: typeof fetch) {
  let response: Response;
  try {
    response = await fetcher('https://purelymail.com/api/v0/' + endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', 'Purelymail-Api-Token': token },
      body: JSON.stringify(payload),
    });
  } catch { throw new PurelymailError(true, { endpoint }); }
  const body: unknown = await response.json().catch(() => null);
  const nested = object(body) && object(body.error) ? body.error : undefined;
  const errorEnvelope = object(body) && (body.type === 'error' || Boolean(body.error) || typeof body.code === 'string');
  const code = safeCode(object(body) ? body.code ?? nested?.code : undefined, [token, typeof payload.password === 'string' ? payload.password : '']);
  if (response.ok && object(body) && !errorEnvelope && object(body.result)) return body.result;
  // Purelymail reports application errors as { type: "error", code, message }
  // even with HTTP 200. Internal errors/timeouts and contradictory responses
  // remain ambiguous; never assume that a mailbox was not created.
  const explicitRejection = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
  const envelopeRejection = response.ok && errorEnvelope && object(body) && !Object.hasOwn(body, 'result') &&
    !!code && !/internal|unknown|timeout|temporar|server|rate|limit/i.test(code);
  throw new PurelymailError(!(explicitRejection || envelopeRejection), { endpoint, status: response.status, code });
}

export async function createPurelymailMailbox(token: string, domain: string, localPart: string, password: string, fetcher: typeof fetch = fetch) {
  await requestPurelymail(token, 'createUser', { userName: localPart, domainName: domain, password, enablePasswordReset: false, sendWelcomeEmail: false }, fetcher);
}

/** getUser takes a full address, unlike createUser. Do not accept an empty result. */
export async function verifyPurelymailMailbox(token: string, email: string, fetcher: typeof fetch = fetch) {
  const result = await requestPurelymail(token, 'getUser', { userName: email }, fetcher);
  if (typeof result.enableSearchIndexing !== 'boolean' || typeof result.recoveryEnabled !== 'boolean' ||
      typeof result.requireTwoFactorAuthentication !== 'boolean' || typeof result.enableSpamFiltering !== 'boolean' ||
      !Array.isArray(result.resetMethods)) throw new PurelymailError(true, { endpoint: 'getUser', code: 'invalidResult' });
}

/** Read-only diagnostic; never expose mailbox identities to the browser. */
export async function listPurelymailUsers(token: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const result = await requestPurelymail(token, 'listUser', {}, fetcher);
  if (!Array.isArray(result.users) || !result.users.every(user => typeof user === 'string' && /^[^\s@]+@[^\s@]+$/.test(user))) {
    throw new PurelymailError(true, { endpoint: 'listUser', code: 'invalidResult' });
  }
  return result.users.map(user => user.toLowerCase());
}

export async function checkPurelymailDomain(token: string, domain: string, fetcher: typeof fetch = fetch) {
  const result = await requestPurelymail(token, 'listDomains', { includeShared: false }, fetcher);
  if (!Array.isArray(result.domains)) throw new PurelymailError(true, { endpoint: 'listDomains', code: 'invalidResult' });
  const owned = result.domains.find(row => object(row) && typeof row.name === 'string' && row.name.toLowerCase() === domain && row.isShared !== true);
  if (!object(owned)) throw new PurelymailError(false, { endpoint: 'listDomains', code: 'domainNotFound' });
  return { symbolicSubaddressing: owned.symbolicSubaddressing === true };
}

export async function deletePurelymailMailbox(token: string, email: string, fetcher: typeof fetch = fetch) {
  await requestPurelymail(token, 'deleteUser', { userName: email }, fetcher);
}
