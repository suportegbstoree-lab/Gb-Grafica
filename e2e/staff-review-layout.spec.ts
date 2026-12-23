import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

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
    'Shopee',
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
    await expect(actions.getByRole('combobox', { name: 'Origem da linha 2' })).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Adicionar observação', exact: true })).toBeVisible();
    expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await dialog.evaluate(el => el.getBoundingClientRect().width >= innerWidth * .9)).toBe(true);
    const valuesBox = (await data.boundingBox())!, actionsBox = (await actions.boundingBox())!;
    expect(actionsBox.y).toBeGreaterThanOrEqual(valuesBox.y + valuesBox.height - 1);
    if (width >= 1366) {
      const bottoms = await actions.locator(':scope > button, :scope > select').evaluateAll(elements => elements.map(el => el.getBoundingClientRect().top));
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
