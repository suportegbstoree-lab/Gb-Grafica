import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1366, height: 768 }, { width: 1024, height: 600 }, { width: 390, height: 844 }]) {
  test(`editor usa uma rolagem de conteúdo em ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/admin/free-pdf?pdf-queue');
    const editor = page.getByRole('region', { name: 'Editor livre de PDF', exact: true });
    await expect(editor.getByTestId('free-pdf-canvas')).toBeVisible();
    if (viewport.width < 768) {
      await editor.getByRole('button', { name: 'Adicionar elemento', exact: true }).click();
      await page.getByRole('dialog', { name: 'Adicionar elemento', exact: true }).getByRole('button', { name: 'Adicionar texto', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Editar elemento', exact: true });
      await expect(dialog.getByLabel('Texto do elemento', { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      const body = dialog.locator('[data-editor-modal-body]');
      expect(await body.evaluate(node => getComputedStyle(node).overflowY)).toBe('auto');
      await dialog.getByRole('button', { name: 'Voltar à página', exact: true }).click();
      await editor.getByRole('button', { name: 'Configurar página e trabalho', exact: true }).click();
      await page.getByText('Código de barras', { exact: true }).click();
      await expect(page.getByLabel('Código de rastreio no editor livre', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Voltar à página', exact: true }).click();
      await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
      await page.getByRole('button', { name: 'Sair do Admin', exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: 'Sair do Admin', exact: true })).toBeInViewport();
      await page.getByRole('button', { name: 'Fechar menu', exact: true }).click();
      await editor.getByTestId('free-pdf-canvas').scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath('editor-responsivo.png') });
      return;
    }
    await editor.getByRole('button', { name: 'Adicionar texto', exact: true }).click();
    await expect(editor.getByLabel('Texto do elemento', { exact: true })).toBeVisible();
    const layout = await editor.getByRole('complementary', { name: 'Elementos e ajustes' }).evaluate(node => {
      const containers: string[] = [];
      for (let current: HTMLElement | null = node as HTMLElement; current; current = current.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(current).overflowY) && current.scrollHeight > current.clientHeight + 1) containers.push(current.id || current.tagName);
      }
      return { containers, documentHeight: document.documentElement.scrollHeight, documentWidth: document.documentElement.scrollWidth, sidebarOverflow: getComputedStyle(node).overflowY };
    });
    expect(layout.documentWidth).toBeLessThanOrEqual(viewport.width);
    expect(layout.sidebarOverflow).toBe('visible');
    if (viewport.width >= 1024) { expect(layout.containers).toEqual(['admin-main']); expect(layout.documentHeight).toBeLessThanOrEqual(viewport.height + 1); }
    await editor.getByText('Código de barras', { exact: true }).click();
    await expect(editor.getByLabel('Código de rastreio no editor livre', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sair do Admin', exact: true }).scrollIntoViewIfNeeded();
    const exit = (await page.getByRole('button', { name: 'Sair do Admin', exact: true }).boundingBox())!;
    expect(exit.y).toBeGreaterThanOrEqual(0); expect(exit.y + exit.height).toBeLessThanOrEqual(viewport.height + 1);
    await editor.getByTestId('free-pdf-canvas').scrollIntoViewIfNeeded();
    await expect(editor.getByTestId('free-pdf-canvas')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('editor-responsivo.png') });
  });
}
