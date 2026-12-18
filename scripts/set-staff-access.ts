import dotenv from 'dotenv';
import { getAdminServices } from '../src/server/firebaseAdmin.js';
import { createAdminAccessBackend } from '../src/server/adminAccess.js';
import { revokeStaffAccess } from '../src/server/staffAccess.js';
import { parseStaffAccessArguments, STAFF_ACCESS_USAGE } from '../src/server/staffAccessCli.js';

dotenv.config({ quiet: true });

async function main() {
  const options = parseStaffAccessArguments(process.argv.slice(2));
  if (options.help) {
    console.log(`${STAFF_ACCESS_USAGE}\nRevoga o acesso de qualquer cargo de funcionário pelo e-mail cadastrado, sem informar o cargo. Administradores usam admin:set. --dry-run apenas confere a conta. A conta de cliente é preservada.`);
    return;
  }
  const { auth } = getAdminServices();
  const account = await auth.getUserByEmail(options.email);
  const backend = createAdminAccessBackend();
  await revokeStaffAccess(backend, account.uid, { dryRun: options.dryRun });
  console.log(options.dryRun
    ? `SIMULAÇÃO: revogar acesso de funcionário de ${options.email}; bancos: ${backend.stores.map(store => store.name).join(', ')}. Nenhuma alteração realizada.`
    : `Acesso de funcionário revogado de ${options.email}; registros bloqueados nos dois bancos, permissões removidas e sessões encerradas. A conta de cliente foi preservada.`);
}

main().catch(error => {
  console.error((error as { code?: string })?.code === 'auth/user-not-found'
    ? 'Nenhuma conta cadastrada com esse e-mail. Nenhum acesso foi alterado.'
    : error instanceof Error ? error.message : 'Não foi possível concluir a revogação.');
  process.exitCode = 1;
});
