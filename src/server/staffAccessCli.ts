export function parseStaffCheckArguments(args: string[]): { help: boolean; email: string } {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return { help: true, email: '' };
  if (args.length !== 2 || args[0] !== '--email') throw new Error('Usage: npm run security:staff-check -- --email <registered-email>');
  const email = args[1].trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Provide a valid registered email.');
  return { help: false, email };
}

export const STAFF_ACCESS_USAGE = 'Uso: npm run staff:set -- --email EMAIL --revoke [--dry-run]';

/** Revocation needs no role ID and can never become an implicit grant. */
export function parseStaffAccessArguments(args: string[]): { help: boolean; email: string; dryRun: boolean } {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return { help: true, email: '', dryRun: false };
  let email = '', revoke = false, dryRun = false;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw new Error(`Argumento repetido: ${flag}. ${STAFF_ACCESS_USAGE}`);
    seen.add(flag);
    if (flag === '--email') {
      email = (args[++i] || '').trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(email)) throw new Error('Informe um e-mail válido.');
    } else if (flag === '--revoke') revoke = true;
    else if (flag === '--dry-run') dryRun = true;
    else throw new Error(`Argumento não aceito: ${flag}. ${STAFF_ACCESS_USAGE}`);
  }
  if (!email || !revoke) throw new Error(STAFF_ACCESS_USAGE);
  return { help: false, email, dryRun };
}
