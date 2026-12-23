/** Matches the configured Firebase Authentication password policy. */
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 4096;
// Firebase accepts this explicit set of non-alphanumeric characters.
const SPECIAL_CHARACTERS = '^$*.[]{}()?"!@#%&/\\,><\':;|_~`-';

export function passwordRequirements(password: string) {
  return [
    { id: 'length', label: 'Pelo menos 12 caracteres', met: password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH },
    { id: 'upper', label: 'Uma letra maiúscula', met: /[A-Z]/.test(password) },
    { id: 'lower', label: 'Uma letra minúscula', met: /[a-z]/.test(password) },
    { id: 'number', label: 'Um número', met: /[0-9]/.test(password) },
    { id: 'special', label: 'Um caractere especial (ex.: !, @, #)', met: [...password].some(char => SPECIAL_CHARACTERS.includes(char)) },
  ];
}

export const isValidAccountPassword = (password: string) => passwordRequirements(password).every(requirement => requirement.met);
export function assertAccountPassword(password: string) {
  if (!isValidAccountPassword(password)) throw Object.assign(new Error('Password policy'), { code: 'auth/password-does-not-meet-requirements' });
}
