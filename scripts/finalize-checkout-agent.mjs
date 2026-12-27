/** Finish the checkout upgrade using the local agent sources, not a prebuilt ZIP. */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const source = name => new URL('tools/print-agent/' + name, root);
const read = name => readFileSync(source(name), 'utf8');
const versionPattern = /\bexport const AGENT_VERSION\s*=\s*(['"])(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)\1/g;
const release = '2026.12.27.1';
const agent = read('agent.mjs');
const versions = [...agent.matchAll(versionPattern)];
if (versions.length !== 1) throw new Error('Não consegui identificar AGENT_VERSION com segurança. Nenhum arquivo foi alterado.');
// Do not label an agent as updated if the actual optimization patch is missing.
for (const fragment of ['includeFile: true', 'signedSource = undefined', "result === 'idle' ? 750 : 1500", "result !== 'done'", "timing: (stage, ms)"]) {
  if (!agent.includes(fragment)) throw new Error('O patch de otimização ainda não foi aplicado: ' + fragment);
}
const previous = versions[0][2];
const parts = x => x.split('.').map(Number);
const newer = (a, b) => {
  a = parts(a); b = parts(b);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const delta = (a[i] ?? 0) - (b[i] ?? 0);
    if (delta) return delta > 0;
  }
  return false;
};
const version = newer(previous, release) ? previous : release;

const tray = read('Bandeja.ps1');
const manual = read('LEIA-ME.md');
const trayPattern = /(Agente GB )\d{4}\.\d{2}\.\d{2}(?:\.\d+)?( - Diagnostico)/g;
const manualPattern = /(\*\*Agente GB )\d{4}\.\d{2}\.\d{2}(?:\.\d+)?(\*\*)/g;
if (!tray.match(trayPattern)?.length || !manual.match(manualPattern)?.length) {
  throw new Error('A identificação da versão na bandeja ou no manual mudou. Nenhum arquivo foi alterado; envie esses arquivos para ajuste.');
}
let updatedManual = manual.replace(manualPattern, (_, before, after) => before + version + after);
if (!updatedManual.includes('### Desempenho do checkout')) {
  const eol = manual.includes('\r\n') ? '\r\n' : '\n';
  const note = 'A fila não aguarda o próximo bip. O agente consulta novas tarefas a cada 750 ms quando ocioso e segue imediatamente para a próxima após concluir o recibo. No diagnóstico, os tempos de consulta/reserva, download, limpeza/renderização, autorização, envio ao Windows e recibo aparecem em milissegundos (não incluem o tempo físico do papel). O novo servidor permite obter a URL do PDF junto da reserva; o agente continua compatível com o endpoint anterior.';
  updatedManual = updatedManual.replace(/(?:\r?\n)*$/, '') + [ '', '', '### Desempenho do checkout', '', note, '' ].join(eol);
}
const updated = [
  ['agent.mjs', agent, agent.replace(versionPattern, (match, _quote, old) => match.replace(old, version))],
  ['Bandeja.ps1', tray, tray.replace(trayPattern, (_, before, after) => before + version + after)],
  ['LEIA-ME.md', manual, updatedManual],
];
for (const [name, before, after] of updated) {
  if (before !== after) writeFileSync(source(name), after);
}
execFileSync(process.execPath, [fileURLToPath(new URL('scripts/package-print-agent.mjs', root))], { stdio: 'inherit' });
console.log('Agente GB ' + version + ': versão sincronizada e pacote regenerado a partir dos arquivos locais.');
