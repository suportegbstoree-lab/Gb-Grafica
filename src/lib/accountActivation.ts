/** The Firebase code is opaque. Only the reset action is supported here. */
export const ACCOUNT_ACTIVATION_PATH = '/ativar-conta';

export function readPasswordResetCode(params: URLSearchParams): string | null {
  const modes = params.getAll('mode'), codes = params.getAll('oobCode');
  if (modes.length !== 1 || modes[0] !== 'resetPassword' || codes.length !== 1) return null;
  const code = codes[0];
  return code && code.length <= 2048 && !/[\s\x00-\x1f\x7f]/.test(code) ? code : null;
}

export function activationCodeFromHash(hash: string): string | null {
  return readPasswordResetCode(new URLSearchParams(hash.replace(/^#/, '')));
}

export interface AccountActivationApi {
  verify(code: string): Promise<string>;
  confirm(code: string, password: string): Promise<void>;
}

export function isInvalidActivationCode(error: unknown): boolean {
  return ['auth/expired-action-code', 'auth/invalid-action-code', 'auth/user-disabled', 'auth/user-not-found'].includes(String((error as { code?: unknown } | null)?.code));
}
