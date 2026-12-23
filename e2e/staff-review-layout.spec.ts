import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseStaffPdfCsv } from '../src/lib/staffPdfCsv';

const header = ['pedido_plataforma', 'barcode', 'af_clean', 'nome', 'prazo_envio', 'quantidade_itens', 'origem'];

async function openReview(page: Page, width: number, height: number, extra = 0) {
  await page.setViewportSize({ width, height });
  await page.goto('/__e2e/staff-pdf?batches&owner=' + randomUUID());
  if (width < 768) await page.getByLabel('Área de PDFs', { exact: true }).selectOption('csv');
  else await page.getByRole('button', { name: 'Planilha e CSV', exact: true }).click();
  const extraColumns = Array.from({ length: extra }, (_, i) => 'coluna_extra_' + (i + 1));
  const rows = Array.from({ length: 51 }, (_, i) => [
    'PED-' + String(i + 1).padStart(4, '0'),
    'BR' + String(2689427616047 + i),
    'Kit de teste',
    i === 0 ? 'NOMESEMESPACO'.repeat(8) : 'Ana',
    '2026-12-23 07:16:13',
    '1',
    i === 0 ? '' : 'Shopee',
    ...extraColumns.map((_, j) => 'Informação da coluna ' + (j + 1)),
  ]);
  await page.getByLabel('Arquivo CSV', { exact: true }).setInputFiles({
    name: 'revisao.csv', mimeType: 'text/csv',
    buffer: Buffer.from([[...header, ...extraColumns], ...rows].map(row => row.join(',')).join('\n')),
  });
  await page.getByRole('button', { name: 'Visualizar planilha importada', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Planilha dos pedidos importados', exact: true });
  await expect(dialog.getByTestId('import-review-order')).toHaveCount(50);
  return dialog;
}

for (const { width, height, extra } of [
  { width: 1920, height: 1080, extra: 0 }, { width: 1366, height: 768, extra: 0 },
  { width: 390, height: 844, extra: 0 }, { width: 1366, height: 768, extra: 11 },
]) {
  test(`revisão sem rolagem horizontal e com ações abaixo em ${width}×${height} (${extra} colunas adicionais)`, async ({ page }) => {
    const dialog = await openReview(page, width, height, extra);
    const list = dialog.locator('[data-import-review-scroll]');
    const first = dialog.getByTestId('import-review-order').first();
    const data = first.locator('[data-import-review-values]');
    const actions = first.getByRole('group', { name: 'Ações da linha 2' });
    await expect(actions.getByRole('button', { name: 'Editar linha', exact: true })).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Excluir linha', exact: true })).toBeVisible();
    const platform = actions.getByRole('combobox', { name: 'Origem da linha 2' });
    await expect(platform).toBeVisible();
    await expect(platform).toHaveClass('ui-inline-select');
    await expect(platform).toHaveValue('');
    await expect(platform.locator('option:checked')).toHaveText('Plataforma');
    expect(await platform.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    expect(await platform.evaluate(el => getComputedStyle(el).borderTopColor)).toBe('rgba(0, 0, 0, 0)');
    const editSize = (await actions.getByRole('button', { name: 'Editar linha', exact: true }).boundingBox())!;
    const platformSize = (await platform.boundingBox())!;
    expect(Math.abs(editSize.height - platformSize.height)).toBeLessThanOrEqual(1);
    // Still a native select, not a clickable icon that loses platform identification.
    await platform.focus();
    await platform.selectOption('shopee');
    await expect(platform).toHaveValue('shopee');
    await expect(platform.locator('option:checked')).toHaveText('Shopee');
    await expect(actions.getByRole('button', { name: 'Adicionar observação', exact: true })).toBeVisible();
    for (const label of ['Editar linha', 'Excluir linha', 'Adicionar observação']) {
      const icon = actions.getByRole('button', { name: label, exact: true });
      await expect(icon).toHaveClass(/admin-icon-action/);
      await expect(icon).toHaveAttribute('title', label);
      await expect(icon.locator('svg')).toBeVisible();
      await expect(icon).toHaveText('');
    }
    expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await dialog.evaluate(el => el.getBoundingClientRect().width >= innerWidth * .9)).toBe(true);
    const valuesBox = (await data.boundingBox())!, actionsBox = (await actions.boundingBox())!;
    expect(actionsBox.y).toBeGreaterThanOrEqual(valuesBox.y + valuesBox.height - 1);
    if (width >= 1366) {
      const centered = await actions.evaluate(el => {
        const bounds = [...el.querySelectorAll(':scope > button, :scope > select')].map(child => child.getBoundingClientRect());
        const group = el.getBoundingClientRect();
        return Math.abs((Math.min(...bounds.map(b => b.left)) + Math.max(...bounds.map(b => b.right))) / 2 - (group.left + group.width / 2)) <= 2;
      });
      expect(centered).toBe(true);
      const bottoms = await actions.locator(':scope > button, :scope > select').evaluateAll(elements => elements.map(el => { const rect = el.getBoundingClientRect(); return rect.top + rect.height / 2; }));
      expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThanOrEqual(2);
      if (!extra) {
        // The deliberately long first name wraps instead of being clipped. A regular
        // order must remain compact regardless of the action controls.
        expect((await dialog.getByTestId('import-review-order').nth(1).boundingBox())!.height).toBeLessThan(130);
        await expect(dialog.getByRole('columnheader', { name: 'barcode', exact: true })).toBeVisible();
      }
    }
    await dialog.screenshot({ path: test.info().outputPath('revisao-inicial.png') });
    await actions.getByRole('button', { name: 'Editar linha', exact: true }).click();
    await first.getByRole('textbox', { name: 'nome, linha 2' }).fill('Nome revisado');
    expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await actions.getByRole('button', { name: 'Salvar linha', exact: true }).click();
    await expect(first).toContainText('Nome Revisado');
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(dialog.getByRole('button', { name: 'Próximas linhas', exact: true })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Próximas linhas', exact: true }).click();
    await expect(dialog.getByTestId('import-review-order')).toHaveCount(1);
    await expect(dialog.getByText('Página 2 de 2', { exact: true })).toBeVisible();
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
    if (extra) {
      await dialog.getByRole('button', { name: 'Próximas colunas', exact: true }).click();
      await expect(dialog.getByText('Informação da coluna 11', { exact: true })).toBeVisible();
      expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    await expect(dialog.getByRole('button', { name: 'Baixar CSV revisado', exact: true })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });
}

test('exclusão em massa seleciona linhas em páginas diferentes, exige confirmação e conserva as demais no CSV', async ({ page }) => {
  const dialog = await openReview(page, 1366, 768);
  await dialog.getByRole('checkbox', { name: 'Selecionar linhas desta página' }).check();
  await expect(dialog.getByText('50 selecionada(s)', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Limpar seleção', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Selecionar linha 2', exact: true }).check();
  await dialog.getByRole('button', { name: 'Próximas linhas', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Selecionar linha 52', exact: true }).check();
  await expect(dialog.getByText('2 selecionada(s)', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Excluir selecionadas', exact: true }).click();
  await dialog.getByRole('button', { name: 'Cancelar exclusão', exact: true }).click();
  await expect(dialog.getByText('51 registro(s)', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Excluir selecionadas', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirmar exclusão de 2 linha(s)', exact: true }).click();
  await expect(dialog.getByTestId('import-review-order')).toHaveCount(49);
  await expect(dialog.getByRole('status')).toContainText('2 linha(s) excluída(s)');
  const event = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Baixar CSV revisado', exact: true }).click();
  const rows = parseStaffPdfCsv(await readFile((await (await event).path())!, 'utf8'));
  expect(rows).toHaveLength(50);
  expect(rows[1][0]).toBe('PED-0002'); expect(rows.at(-1)![0]).toBe('PED-0050');
});
