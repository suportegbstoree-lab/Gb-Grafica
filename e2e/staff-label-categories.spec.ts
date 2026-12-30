import { test, expect, type Page, type Locator } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { createHash, randomUUID } from "node:crypto";
import { zipSync, strToU8 } from "fflate";

async function pressCreateCategory(scope: Page | Locator) {
  const button = scope.getByRole('button', { name: 'Criar categoria', exact: true });
  if (!await button.isVisible()) await scope.locator('summary').filter({ hasText: /^Gerenciar categorias/ }).click();
  await button.click();
}

async function makeLabels(
  pages: Array<{ tracking: string; rows: Array<[string, string, number | string, string?]> } | null>,
) {
  const pdf = await PDFDocument.create();
  for (const label of pages) {
    const page = pdf.addPage([450, 400]);
    if (!label) continue;
    const write = (s: string, x: number, y: number) => page.drawText(s, { x, y, size: 8 });
    write("Código de Rastreamento: " + label.tracking, 15, 360);
    const columns = [15, 40, 120, 300, 400];
    ["Nº", "SKU", "DESCRIÇÃO", "VARIAÇÃO", "QTD"].forEach((s, i) => write(s, columns[i], 300));
    let y = 286;
    for (const [i, [sku, description, qty, variation = ""]] of label.rows.entries()) {
      [String(i + 1), sku, description, variation, String(qty)].forEach((s, j) => {
        if (s) write(s, columns[j], y);
      });
      y -= 16;
    }
    write("Total", 306, y);
    write(String(label.rows.reduce((sum, row) => sum + (Number(row[2]) || 0), 0)), columns[4], y);
  }
  return Buffer.from(await pdf.save());
}

test("categoriza o produto uma vez para toda a equipe e conclui cada PDF independentemente", async ({
  page,
  browser,
}) => {
  const store = randomUUID();
  const url = "/__e2e/imported-labels?resume&label-store=" + store;
  await page.goto(url);
  const pane = page.getByRole("region", { name: "Importação de etiquetas" });
  const makeFile = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
  const weekly = makeFile(
    "semana.pdf",
    await makeLabels([
      {
        tracking: "BR123456789012A",
        rows: [
          ["010", "Planner", 2],
          ["011", "Adesivo", 1],
        ],
      },
      { tracking: "BR123456789012B", rows: [["010", "Planner", 1]] },
    ]),
  );
  const single = makeFile(
    "dia.pdf",
    await makeLabels([{ tracking: "BR123456789012C", rows: [["010", "Planner", 1]] }]),
  );
  await expect(pane.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles([weekly, single]);
  await expect(pane.getByText("Crie a primeira categoria", { exact: false })).toBeVisible();
  const finish = pane.getByRole("button", { name: "Concluir importação" });
  await expect(finish).toBeDisabled();
  await pane.getByRole('region', { name: 'Classificação das etiquetas', exact: true }).getByRole('button', { name: 'Criar primeira categoria', exact: true }).click();
  await expect(pane.getByLabel('Nome da categoria')).toBeFocused();
  await pane.getByLabel("Nome da categoria").fill("Cadernos personalizados");
  await pressCreateCategory(pane);
  const task = pane.getByRole('region', { name: 'Classificação das etiquetas', exact: true });
  const classify = task.getByRole('button', { name: 'Classificar etiquetas', exact: true });
  await expect(classify).toBeVisible(); await expect(classify).toHaveCSS('background-color', 'rgb(190, 24, 93)');
  await classify.click(); await expect(pane.getByRole('heading', { name: 'Escolha a categoria de cada produto', exact: true })).toBeFocused();
  expect((await task.boundingBox())!.y).toBeLessThan((await pane.getByRole('region', { name: 'PDF completo sem os excluídos', exact: true }).boundingBox())!.y);
  await page.setViewportSize({ width: 390, height: 844 });
  await task.scrollIntoViewIfNeeded(); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath('classificar-etiquetas-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 960 });
  const planner = pane.getByRole("article").filter({ hasText: "SKU 010" });
  await planner.getByLabel("Categoria do produto").selectOption({ label: "Cadernos personalizados" });
  await expect(planner.getByText("A categoria será usada nas 2 etiqueta(s) e nas próximas importações deste produto, para toda a equipe.")).toBeVisible();
  await expect(finish).toBeDisabled();
  await planner.getByRole("button", { name: "Confirmar categoria" }).click();
  await expect(pane.getByText(/1 de 2 etiqueta\(s\)/)).toBeVisible();
  await pane.getByLabel("PDF em revisão").selectOption({ label: "dia.pdf · 1 etiqueta(s)" });
  await finish.click();
  await expect(pane.getByText("Importação concluída · 1 etiqueta(s).", { exact: true })).toBeVisible();
  await page.reload();
  await pane.getByLabel("PDF em revisão").selectOption({ label: "semana.pdf · 2 etiqueta(s)" });
  await expect(finish).toBeDisabled();
  await expect(pane.getByRole("article")).toHaveCount(1);
  await pressCreateCategory(pane);
  await pane.getByLabel("Nome da categoria").fill("Adesivos");
  await pressCreateCategory(pane);
  const sticker = pane.getByRole("article");
  await sticker.getByLabel("Categoria do produto").selectOption({ label: "Adesivos" });
  await sticker.getByRole("button", { name: "Confirmar categoria" }).click();
  await finish.click();
  await expect(pane.getByText("Importação concluída · 2 etiqueta(s).", { exact: true })).toBeVisible();
  await expect(pane.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles(weekly);
  await expect(pane.getByRole("status")).toContainText("0 PDF(s) novo(s)");
  await expect(pane.getByLabel("PDF em revisão").locator("option")).toHaveCount(2);
  const other = await browser.newPage({ baseURL: "http://127.0.0.1:4173" });
  try {
    await other.goto(url + "&owner=outra-pessoa");
    const next = other.getByRole("region", { name: "Importação de etiquetas" });
    await next
      .getByLabel("PDF em revisão")
      .selectOption({ label: "semana.pdf · 2 etiqueta(s) · Concluído" });
    await expect(next.getByText("Importação concluída · 2 etiqueta(s).")).toBeVisible();
    await next.getByText("Conferir etiquetas (2)").click();
    await expect(next.getByText(/Adesivo · SKU 011 · Adesivos/)).toBeVisible();
    await expect(next.getByText(/Planner · SKU 010 · Cadernos personalizados/)).toHaveCount(2);
    const secondPage = next.getByRole("listitem").filter({ hasText: "Página 2" });
    await secondPage.getByRole("button", { name: "Visualizar", exact: true }).click();
    const preview = other.getByRole("dialog", { name: "Visualizar etiqueta · Página 2", exact: true });
    const pdfBytes = await preview
      .locator('iframe[title="PDF das etiquetas"]')
      .evaluate(async (element: HTMLIFrameElement) =>
        Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())),
      );
    expect((await PDFDocument.load(new Uint8Array(pdfBytes))).getPageCount()).toBe(1);
    await preview.getByRole("button", { name: "Fechar visualização", exact: true }).click();
    await next.getByRole("button", { name: "Imprimir PDF completo" }).click();
    const sheets = other.getByRole("dialog", { name: "PDF completo sem os excluídos", exact: true });
    const combined = await sheets
      .locator('iframe[title="PDF das etiquetas"]')
      .evaluate(async (element: HTMLIFrameElement) =>
        Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())),
      );
    expect((await PDFDocument.load(new Uint8Array(combined))).getPageCount()).toBe(2);
    await sheets.getByRole("button", { name: "Fechar visualização", exact: true }).click();
    await next.getByText("Gerenciar categorias (2)").click();
    const shortAction = next.getByRole("button", { name: "Editar categoria Adesivos" });
    const longAction = next.getByRole("button", { name: "Editar categoria Cadernos personalizados" });
    expect(Math.abs((await shortAction.boundingBox())!.x - (await longAction.boundingBox())!.x)).toBeLessThan(2);
    await shortAction.click();
    await next.getByLabel("Novo nome da categoria").fill("Cartelas");
    await next.getByRole("button", { name: "Salvar nome" }).click();
    await expect(next.getByText(/Adesivo · SKU 011 · Cartelas/)).toBeVisible();
    await next.getByRole("button", { name: "Excluir categoria Cartelas" }).click();
    await other.getByRole("button", { name: "Confirmar exclusão" }).click();
    await expect(next.getByText(/1 de 2 etiqueta\(s\)/)).toBeVisible();
    const firstPage = next.getByRole("listitem").filter({ hasText: "Página 1" });
    await firstPage.getByRole("button", { name: "Excluir etiqueta" }).click();
    await other.getByRole("button", { name: "Voltar", exact: true }).click();
    await expect(firstPage).toBeVisible();
    await firstPage.getByRole("button", { name: "Excluir etiqueta" }).click();
    await other.getByRole("button", { name: "Confirmar exclusão" }).click();
    await expect(firstPage).toHaveCount(0);
    await expect(secondPage).toBeVisible();
    await next.getByRole("button", { name: "Excluir etiquetas do arquivo", exact: true }).click();
    await other.getByRole("button", { name: "Confirmar exclusão" }).click();
    await expect(next.getByLabel("PDF em revisão").locator("option")).toHaveCount(1);
    await pane.getByRole("button", { name: "Atualizar importações e categorias" }).click();
    await expect(pane.getByLabel("PDF em revisão").locator("option")).toHaveCount(1);
  } finally {
    await other.close();
  }
});
test("uma página sem texto exige identificação e categoria antes de concluir", async ({ page }) => {
  await page.goto("/__e2e/imported-labels?resume&label-store=" + randomUUID());
  await expect(page.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await page
    .getByLabel("PDFs de etiquetas", { exact: true })
    .setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: await makeLabels([null]) });
  await expect(page.getByRole("button", { name: "Concluir importação" })).toBeDisabled();
  await expect(page.getByText("Leitura incompleta em 1 de 1 etiqueta(s)",{exact:true})).toBeVisible();
  await expect(page.getByText(/Faltam categorias/)).toHaveCount(0);
  await page.getByText("Identificar produtos manualmente", { exact: false }).click();
  await page.getByLabel("SKU", { exact: true }).fill("00012");
  await page.getByLabel("Descrição", { exact: true }).fill("Caderno da foto");
  await page.getByRole("button", { name: "Confirmar produtos da etiqueta" }).click();
  await expect(page.getByRole("article")).toContainText("SKU 00012");
  await expect(page.getByRole("button", { name: "Concluir importação" })).toBeDisabled();
});

test("quantidade ilegível preserva os produtos, reutiliza a categoria e permite concluir o PDF", async ({page}) => {
  await page.goto("/__e2e/imported-labels?resume&label-store="+randomUUID());
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"quantidades.pdf",mimeType:"application/pdf",buffer:await makeLabels([
      {tracking:"BR100A",rows:[["010","Planner","?"]]},
      {tracking:"BR100B",rows:[["010","Planner",""]]},
      {tracking:"BR100C",rows:[["010","Planner","1.0"]]},
    ]),
  });
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByText(/Conferir quantidades/)).toHaveCount(0);
  await expect(page.getByText(/Leitura incompleta em/)).toHaveCount(0);
  await expect(page.getByText(/3 de 3 etiqueta\(s\)/)).toBeVisible();
  await page.getByLabel("Nome da categoria").fill("Planners");
  await pressCreateCategory(page);
  const product=page.getByRole("article");
  await product.getByLabel("Categoria do produto").selectOption({label:"Planners"});
  await product.getByRole("button",{name:"Confirmar categoria"}).click();
  await expect(page.getByText(/Faltam categorias/)).toHaveCount(0);
  await page.getByRole("button",{name:"Concluir importação"}).click();
  await expect(page.getByText("Importação concluída · 3 etiqueta(s).",{exact:true})).toBeVisible();
});

test("mantém os produtos já reconhecidos ao completar uma leitura parcial manualmente", async ({page}) => {
  await page.goto("/__e2e/imported-labels?resume&label-store="+randomUUID());
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"parcial.pdf",mimeType:"application/pdf",buffer:await makeLabels([
      {tracking:"BR100A",rows:[["010","Planner","?"],["","",1]]},
    ]),
  });
  await expect(page.getByText("Leitura incompleta em 1 de 1 etiqueta(s)",{exact:true})).toBeVisible();
  await expect(page.getByText(/Conferir quantidades/)).toHaveCount(0);
  await expect(page.getByRole("article")).toContainText("SKU 010");
  await page.getByText("Identificar produtos manualmente",{exact:false}).click();
  await expect(page.getByLabel("SKU",{exact:true})).toHaveValue("010");
  await expect(page.getByLabel("Descrição",{exact:true})).toHaveValue("Planner");
  await page.getByRole("button",{name:"Adicionar outro produto"}).click();
  await page.getByLabel("SKU",{exact:true}).nth(1).fill("011");
  await page.getByLabel("Descrição",{exact:true}).nth(1).fill("Adesivo");
  await page.getByRole("button",{name:"Confirmar produtos da etiqueta"}).click();
  await expect(page.getByText(/Leitura incompleta em/)).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByRole("article").filter({hasText:"SKU 010"})).toContainText("Planner");
  await expect(page.getByRole("article").filter({hasText:"SKU 011"})).toContainText("Adesivo");
});

test("reprocessa erros antigos pelo Firebase e retoma uma falha de download sem novo upload", async ({page}) => {
  const store=randomUUID(),prefix="/__e2e/label-api/"+store;
  const cat=await (await page.request.post(prefix+"/create",{data:{name:"Planners"}})).json();
  const key=createHash("sha256").update(JSON.stringify(["sku","010"])).digest("hex");
  expect((await page.request.post(prefix+"/assign",{data:{key,categoryId:cat.id}})).ok()).toBe(true);
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  // Store metadata produced by the previous reader, while retaining the actual PDF bytes.
  let uploads=0,reparses=0,downloads=0;
  await page.route("**/archive/upload/pages",async route=>{
    uploads++;
    const body=route.request().postDataJSON();
    for(const page of body.pages) page.label={products:[],issue:"Produto ou quantidade ilegível na tabela."};
    await route.continue({postData:JSON.stringify(body)});
  });
  page.on("request",request=>{
    if(request.url().endsWith("/archive/reparse")) reparses++;
    if(request.url().includes("/__e2e/uploads/")) downloads++;
  });
  const failedDownload="**/__e2e/uploads/*-2.pdf";
  await page.route(failedDownload,route=>route.fulfill({status:503,body:""}));
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"legado.pdf",mimeType:"application/pdf",buffer:await makeLabels([
      {tracking:"BR100A",rows:[["010","Planner","?"]]},
      {tracking:"BR100B",rows:[["010","Planner",1]]},
    ]),
  });
  await expect(page.getByRole("alert")).toContainText("Não foi possível reler 1 etiqueta(s)");
  await expect(page.getByText("Leitura incompleta em 1 de 2 etiqueta(s)",{exact:true})).toBeVisible();
  await expect(page.getByText(/Faltam categorias/)).toHaveCount(0);
  await expect(page.getByText(/Conferir quantidades/)).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Concluir importação"})).toBeDisabled();
  await page.unroute(failedDownload);
  await page.getByRole("button",{name:"Reprocessar leitura",exact:true}).click();
  await expect(page.getByRole("status")).toContainText("Leitura atualizada");
  await expect(page.getByText(/Leitura incompleta em/)).toHaveCount(0);
  await expect(page.getByText(/Faltam categorias/)).toHaveCount(0);
  await page.getByRole("button",{name:"Concluir importação"}).click();
  await expect(page.getByText("Importação concluída · 2 etiqueta(s).",{exact:true})).toBeVisible();
  const beforeReload={uploads,reparses,downloads};
  await page.reload();
  await expect(page.getByText("Importação concluída · 2 etiqueta(s).",{exact:true})).toBeVisible();
  expect({uploads,reparses,downloads}).toEqual(beforeReload);
  expect(uploads).toBe(1);
  expect(reparses).toBe(2);
});

test("envia uma revisão antiga ao Firebase preservando a identificação manual", async ({ page }) => {
  const file = { name: "antigo.pdf", mimeType: "application/pdf", buffer: await makeLabels([null]) };
  const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
  const record = {
    id: hash(file.buffer),
    name: file.name,
    importedAt: Date.now(),
    pages: [
      {
        products: [
          {
            key: hash(JSON.stringify(["sku", "MANUAL"])),
            sku: "MANUAL",
            description: "Identificado pela equipe",
            variation: "",
          },
        ],
      },
    ],
  };
  await page.goto("/__e2e/imported-labels?resume&label-store=" + randomUUID());
  await page.evaluate(async (record) => {
    await new Promise<void>((resolve, reject) => {
      const pending = indexedDB.open("gb-label-imports", 1);
      pending.onupgradeneeded = () => pending.result.createObjectStore("imports");
      pending.onsuccess = () => {
        const db = pending.result,
          tx = db.transaction("imports", "readwrite");
        tx.objectStore("imports").put(record, ["fixture-owner", record.id]);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      pending.onerror = () => reject(pending.error);
    });
  }, record);
  await expect(page.getByText(/Esta revisão foi salva neste navegador/)).toBeVisible();
  await expect(page.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles(file);
  await expect(page.getByRole("article")).toContainText("Identificado pela equipe");
  await page.reload();
  await expect(page.getByRole("article")).toContainText("SKU MANUAL");
  await expect(
    page.getByRole("button", { name: "Excluir etiquetas do arquivo", exact: true }),
  ).toBeEnabled();
});

test("retoma um arquivo interrompido sem duplicar as páginas gravadas", async ({ page }) => {
  await page.goto("/__e2e/imported-labels?resume&label-store=" + randomUUID());
  const file = {
    name: "semana-interrompida.pdf",
    mimeType: "application/pdf",
    buffer: await makeLabels(Array.from({ length: 21 }, () => null)),
  };
  let batches = 0;
  const route = "**/archive/upload/pages";
  await page.route(route, async (r) => {
    if (++batches === 2) return r.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    return r.continue();
  });
  await expect(page.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles(file);
  await expect(page.getByText(/Envio incompleto · 20 de 21/)).toBeVisible();
  await page.unroute(route);
  const resumedPages: number[] = [];
  await page.route(route, async (request) => {
    resumedPages.push(
      ...request
        .request()
        .postDataJSON()
        .pages.map((p: { number: number }) => p.number),
    );
    return request.continue();
  });
  await page.reload();
  await expect(page.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles(file);
  await expect(page.getByText("Conferir etiquetas (21)")).toBeVisible();
  expect(resumedPages).toEqual([21]);
  await page.getByRole("button", { name: "Excluir etiquetas do arquivo", exact: true }).click();
  await page.getByRole("button", { name: "Confirmar exclusão" }).click();
  await expect(page.getByLabel("PDF em revisão")).toHaveCount(0);
});

test("visualiza e imprime o PDF salvo dentro do painel com a política de segurança do site", async ({
  page,
}) => {
  await page.goto("/__e2e/imported-labels?resume&label-store=" + randomUUID());
  const pane = page.getByRole("region", { name: "Importação de etiquetas" });
  const file = pane.getByLabel("PDFs de etiquetas", { exact: true });
  await expect(file).toBeEnabled();
  await file.setInputFiles({
    name: "visualizacao.pdf",
    mimeType: "application/pdf",
    buffer: await makeLabels([{ tracking: "BR123456789012A", rows: [["010", "Planner", 1]] }]),
  });
  await pane.getByText("Conferir etiquetas (1)").click();
  await page.evaluate(() => {
    const state = { blobs: new Map<string, Blob>(), revoked: [] as string[] };
    (window as any).__labelViewer = state;
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      if (blob instanceof Blob) state.blobs.set(url, blob);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      state.revoked.push(url);
      revoke(url);
    };
  });
  const headers = (await page.request.get("/__e2e/email-csp")).headers();
  await page.evaluate((policy) => {
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = policy;
    document.head.append(meta);
    window.open = () => {
      throw new Error("Uma visualização interna não deve abrir outra aba.");
    };
  }, headers["content-security-policy"]);
  const originalUrl = page.url();
  await pane.getByRole("listitem").getByRole("button", { name: "Visualizar", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Visualizar etiqueta · Página 1", exact: true });
  const frame = modal.locator('iframe[title="PDF das etiquetas"]');
  await expect(frame).toHaveAttribute("src", /^blob:/);
  const pdfBytes = await frame.evaluate(async (frame: HTMLIFrameElement) =>
    Array.from(new Uint8Array(await (window as any).__labelViewer.blobs.get(frame.src).arrayBuffer())),
  );
  const pdf = await PDFDocument.load(new Uint8Array(pdfBytes));
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getPage(0).getSize()).toEqual({ width: 450, height: 400 });
  await expect(modal.getByRole("button", { name: "Imprimir", exact: true })).toBeEnabled();
  await frame.evaluate((frame: HTMLIFrameElement) => {
    frame.contentWindow!.print = () => {
      frame.dataset.printed = "yes";
    };
  });
  await modal.getByRole("button", { name: "Imprimir", exact: true }).click();
  await expect(frame).toHaveAttribute("data-printed", "yes");
  await expect(pane.getByRole("alert")).toHaveCount(0);
  expect(page.url()).toBe(originalUrl);
  const resource = await frame.getAttribute("src");
  await modal.getByRole("button", { name: "Fechar visualização", exact: true }).click();
  expect(
    await page.evaluate((url) => (window as any).__labelViewer.revoked.includes(url), resource),
  ).toBe(true);
});

test("o viewer informa a falha de download e permite tentar novamente no próprio painel", async ({
  page,
}) => {
  await page.goto("/__e2e/imported-labels?resume&label-store=" + randomUUID());
  const pane = page.getByRole("region", { name: "Importação de etiquetas" });
  await expect(pane.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles({
    name: "retry.pdf",
    mimeType: "application/pdf",
    buffer: await makeLabels([null]),
  });
  await pane.getByText("Conferir etiquetas (1)").click();
  const download = "**/__e2e/uploads/**";
  await page.route(download, (route) => route.fulfill({ status: 503, body: "Indisponível" }));
  await pane.getByRole("listitem").getByRole("button", { name: "Visualizar", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Visualizar etiqueta · Página 1", exact: true });
  await expect(modal.getByRole("alert")).toHaveText(
    "Não foi possível baixar a etiqueta salva. Tente novamente.",
  );
  await page.unroute(download);
  await modal.getByRole("button", { name: "Tentar novamente", exact: true }).click();
  await expect(modal.locator('iframe[title="PDF das etiquetas"]')).toBeVisible();
  await expect(modal.getByRole("alert")).toHaveCount(0);
  await modal.getByRole("button", { name: "Fechar visualização", exact: true }).click();
  await expect(
    pane.getByRole("button", { name: "Excluir etiquetas do arquivo", exact: true }),
  ).toBeEnabled();
});

test("exclui um produto pendente, separa os PDFs e permite concluir só as etiquetas ativas", async ({
  page,
}) => {
  await page.goto("/__e2e/imported-labels?resume&label-store=" + randomUUID());
  const pane = page.getByRole("region", { name: "Importação de etiquetas" });
  await expect(pane.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles({
    name: "revisao.pdf",
    mimeType: "application/pdf",
    buffer: await makeLabels([
      { tracking: "BR123456789012A", rows: [["CANCELAR", "Pedido cancelado", 1]] },
      { tracking: "BR123456789012B", rows: [["ATIVO", "Agenda", 1]] },
      { tracking: "BR123456789012C", rows: [["CANCELAR", "Pedido cancelado", 1]] },
      { tracking: "BR123456789012D", rows: [["ATIVO", "Agenda", 1]] },
    ]),
  });
  await pane
    .getByRole("article")
    .filter({ hasText: "SKU CANCELAR" })
    .getByRole("button", { name: "Excluir", exact: true })
    .click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("2 etiqueta(s) inteira(s)");
  await confirmation.getByRole("button", { name: "Confirmar exclusão" }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(pane.getByRole("article")).toHaveCount(1);
  const active = pane.getByRole("region", { name: "PDF completo sem os excluídos", exact: true });
  const cancelled = pane.getByRole("region", { name: "PDF de etiquetas excluídas", exact: true });
  await expect(active).toContainText("2 etiqueta(s)");
  await expect(cancelled).toContainText("2 etiqueta(s)");
  await pane.getByLabel("Nome da categoria").fill("Agendas");
  await pressCreateCategory(pane);
  await pane.getByLabel("Categoria do produto").selectOption({ label: "Agendas" });
  await pane.getByRole("button", { name: "Confirmar categoria", exact: true }).click();
  await pane.getByRole("button", { name: "Concluir importação", exact: true }).click();
  await expect(pane.getByText("Importação concluída · 2 etiqueta(s).", { exact: true })).toBeVisible();
  for (const field of [active, cancelled]) {
    const transfer = page.waitForEvent("download");
    await field.getByRole("button", { name: "Baixar PDF", exact: true }).click();
    const download = await transfer;
    const { readFile } = await import("node:fs/promises");
    const result = await PDFDocument.load(await readFile((await download.path())!));
    expect(result.getPageCount()).toBe(2);
  }
  await page.reload();
  await expect(cancelled).toContainText("2 etiqueta(s)");
  await pane.getByText("Conferir etiquetas (2)").click();
  await expect(pane.getByRole("listitem").filter({ hasText: "Página 1" })).toHaveCount(0);
  await expect(pane.getByRole("listitem").filter({ hasText: "Página 3" })).toHaveCount(0);
  for (const n of [2, 4]) {
    const row = pane.getByRole("listitem").filter({ hasText: "Página " + n });
    await row.getByRole("button", { name: "Excluir etiqueta", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
    await expect(row).toHaveCount(0);
  }
  await expect(active.getByRole("button", { name: "Visualizar", exact: true })).toBeDisabled();
  await expect(cancelled).toContainText("4 etiqueta(s)");
});

test("vincula IDs por produto e variação, compartilha e permite alterar e remover depois de recarregar", async ({
  page,
  browser,
}) => {
  const url = "/__e2e/imported-labels?resume&label-store=" + randomUUID();
  await page.goto(url);
  const pane = page.getByRole("region", { name: "Importação de etiquetas" });
  await expect(pane.getByLabel("PDFs de etiquetas", { exact: true })).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles({
    name: "vinculos.pdf",
    mimeType: "application/pdf",
    buffer: await makeLabels([
      { tracking: "BR123456789012A", rows: [["001A", "Caderneta", 1, "Rosa"]] },
      { tracking: "BR123456789012B", rows: [["001A", "Caderneta", 1, "Azul"]] },
    ]),
  });
  const details = pane
    .locator("details")
    .filter({ has: page.locator("summary").filter({ hasText: "Vínculos com bases" }) });
  await details.locator(":scope > summary").click();
  const rose = details.getByRole("listitem").filter({ hasText: "Rosa" });
  const blue = details.getByRole("listitem").filter({ hasText: "Azul" });
  await rose.getByRole("button", { name: "Selecionar base", exact: true }).click();
  let picker = page.getByRole("dialog", { name: "Escolher base do produto", exact: true });
  await picker.getByLabel("Filtrar por nome").fill("Kit de teste");
  await picker.getByRole("button", { name: "Kit de teste.pdf", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Salvar vínculo", exact: true })
    .click();
  await expect(rose.locator("code")).toHaveText("a".repeat(32));
  await expect(blue.getByText("Sem base identificada na etiqueta", { exact: true })).toBeVisible();
  await blue.getByRole("button", { name: "Selecionar base", exact: true }).click();
  picker = page.getByRole("dialog", { name: "Escolher base do produto", exact: true });
  await picker.getByRole("button", { name: "Base alternativa.pdf", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Salvar vínculo", exact: true })
    .click();
  await expect(blue.locator("code")).toHaveText("c".repeat(32));
  await page.reload();
  await details.locator(":scope > summary").click();
  await expect(rose.locator("code")).toHaveText("a".repeat(32));
  await expect(blue.locator("code")).toHaveText("c".repeat(32));
  const other = await browser.newPage({ baseURL: "http://127.0.0.1:4173" });
  try {
    await other.goto(url + "&owner=outra-pessoa");
    const shared = other
      .locator("details")
      .filter({ has: other.locator("summary").filter({ hasText: "Vínculos com bases" }) });
    await shared.locator(":scope > summary").click();
    const row = shared.getByRole("listitem").filter({ hasText: "Rosa" });
    await expect(row.locator("code")).toHaveText("a".repeat(32));
    await row.getByRole("button", { name: "Alterar base", exact: true }).click();
    await other
      .getByRole("dialog", { name: "Escolher base do produto", exact: true })
      .getByRole("button", { name: "Base alternativa.pdf", exact: true })
      .click();
    await other
      .getByRole("alertdialog")
      .getByRole("button", { name: "Salvar vínculo", exact: true })
      .click();
    await expect(row.locator("code")).toHaveText("c".repeat(32));
    await row.getByRole("button", { name: "Remover vínculo", exact: true }).click();
    await other
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remover vínculo", exact: true })
      .click();
    await expect(row.getByText("Manual · Sem base vinculada", { exact: true })).toBeVisible();
    await details.getByRole("button", { name: "Atualizar bases e vínculos", exact: true }).click();
    await expect(rose.getByText("Manual · Sem base vinculada", { exact: true })).toBeVisible();
    await expect(blue.locator("code")).toHaveText("c".repeat(32));
  } finally {
    await other.close();
  }
});

test("remove vínculo identificado automaticamente e mantém a negativa após atualizar", async ({ page }) => {
  const url = "/__e2e/imported-labels?resume&label-store=" + randomUUID();
  await page.goto(url);
  await page.getByLabel("PDFs de etiquetas", { exact: true }).setInputFiles({
    name: "automatico.pdf", mimeType: "application/pdf",
    buffer: await makeLabels([{ tracking: "BR123456789012A", rows: [["001A", "Agenda", 1, "Kit de teste"]] }]),
  });
  const details = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: "Vínculos com bases" }) });
  await details.locator(":scope > summary").click();
  const row = details.getByRole("listitem");
  await expect(row.getByText("Kit de teste.pdf · Identificada automaticamente", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Alterar base", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Remover vínculo", exact: true }).click();
  const modal = page.getByRole("alertdialog");
  await expect(modal).toContainText("A identificação automática ficará bloqueada");
  await modal.getByRole("button", { name: "Remover vínculo", exact: true }).click();
  await expect(row.getByText("Manual · Sem base vinculada", { exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Atualizar bases e vínculos" }).click();
  await expect(row.getByText("Manual · Sem base vinculada", { exact: true })).toBeVisible();
  await page.reload();
  await details.locator(":scope > summary").click();
  await expect(row.getByText("Manual · Sem base vinculada", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Selecionar base", exact: true }).click();
  await page.getByRole("dialog", { name: "Escolher base do produto" }).getByRole("button", { name: "Kit de teste.pdf", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Salvar vínculo", exact: true }).click();
  await expect(row.locator("code")).toHaveText("a".repeat(32));
});

test("sugere a base pela variação, exige confirmação e mantém a escolha manual e os vínculos existentes", async ({page}) => {
  const url="/__e2e/imported-labels?resume&label-suggestions&label-store="+randomUUID();
  let writes=0;
  page.on("request",request=>{ if(request.url().endsWith("/base-bindings/save")) writes++; });
  await page.goto(url);
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"sugestoes.pdf",mimeType:"application/pdf",buffer:await makeLabels([
      {tracking:"BR100A",rows:[["10588006940","Caderneta de saude",1,"Gatinhas Brancas"]]},
    ]),
  });
  const details=page.locator("details").filter({has:page.locator("summary").filter({hasText:"Vínculos com bases"})});
  await details.locator(":scope > summary").click();
  const row=details.getByRole("listitem");
  await row.getByRole("button",{name:"Selecionar base",exact:true}).click();
  const picker=page.getByRole("dialog",{name:"Escolher base do produto",exact:true});
  const suggested=picker.getByRole("region",{name:"Sugestões de bases",exact:true});
  await expect(picker.getByText(/SKU 10588006940/)).toBeVisible();
  await expect(suggested.getByRole("button")).toHaveCount(1);
  const choice=suggested.getByRole("button",{name:"Caderneta de saúde · Gatinha Branca.pdf",exact:true});
  await expect(choice).toContainText("Sugestão");
  await expect(choice).toContainText("Variação em comum");
  expect(writes).toBe(0);
  await choice.click();
  await expect(page.getByRole("alertdialog")).toContainText("Gatinha Branca.pdf");
  expect(writes).toBe(0);
  await page.getByRole("alertdialog").getByRole("button",{name:"Voltar",exact:true}).click();
  await expect(row.getByText("Sem base identificada na etiqueta",{exact:true})).toBeVisible();
  await row.getByRole("button",{name:"Selecionar base",exact:true}).click();
  await choice.click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Salvar vínculo",exact:true}).click();
  await expect(row.locator("code")).toHaveText("d".repeat(32));
  expect(writes).toBe(1);
  await page.reload();
  await details.locator(":scope > summary").click();
  await expect(row.locator("code")).toHaveText("d".repeat(32));
  await row.getByRole("button",{name:"Alterar base",exact:true}).click();
  await expect(choice).toHaveAttribute("aria-pressed","true");
  expect(writes).toBe(1);
  await picker.getByLabel("Filtrar por nome").fill("alternativa");
  await expect(picker.getByRole("button",{name:"Caderneta de saúde · Gatinha Branca.pdf",exact:true})).toHaveCount(0);
  await picker.getByRole("button",{name:"Base alternativa.pdf",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Salvar vínculo",exact:true}).click();
  await expect(row.locator("code")).toHaveText("c".repeat(32));
  expect(writes).toBe(2);
});

test("CSV associa linhas repetidas à mesma etiqueta e exclui canceladas, preservando IDs ao recarregar e enviar à fila",async({page})=>{
  const store=randomUUID(),prefix="/__e2e/label-api/"+store;
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  const codes=["BR123456789012A","BR123456789012B","BR123456789012C"];
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"etiquetas-correspondentes.pdf",mimeType:"application/pdf",buffer:await makeLabels(codes.map(tracking=>({tracking,rows:[["010","Planner",1]]}))),
  });
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  const [header]=await (await page.request.post(prefix+"/archive/list",{data:{}})).json();
  expect((await page.request.post(prefix+"/archive/exclude",{data:{id:header.id,revision:header.revision,numbers:[3]}})).ok()).toBe(true);
  await page.goto("/__e2e/staff-pdf?resume&label-store="+store);
  await page.getByRole("button",{name:"Planilha e CSV",exact:true}).click();
  await page.getByLabel("Arquivo CSV",{exact:true}).setInputFiles({
    name:"pedidos.csv",mimeType:"text/csv",buffer:Buffer.from(
      "modelo,nome,barcode\n"+[codes[0],codes[0],codes[1],codes[2]].map((code,i)=>`Kit de teste,Nome ${i},${code}`).join("\n")),
  });
  await expect(page.getByRole("region",{name:"Correspondência de etiquetas",exact:true})).toContainText("3 de 4 pedido(s) com etiqueta localizada");
  const row=(number:number)=>page.getByRole("row").filter({has:page.getByLabel("Rastreio do registro "+number,{exact:true})});
  for(const n of [2,3]) await expect(row(n)).toContainText("etiquetas-correspondentes.pdf · página 1");
  await expect(row(4)).toContainText("etiquetas-correspondentes.pdf · página 2");
  await expect(row(5)).toContainText("Nenhuma etiqueta localizada");
  await page.getByRole("button",{name:"Enviar todos os pedidos válidos à fila",exact:true}).click();
  await expect(page.getByText("Planilha enviada à fila para revisão.",{exact:true})).toBeVisible();
  const records=await page.evaluate(async()=>new Promise<any[]>((resolve,reject)=>{
    const opening=indexedDB.open("gb-staff-pdf",1);
    opening.onsuccess=()=>{
      const db=opening.result,read=db.transaction("workspace").objectStore("workspace").getAll();
      read.onsuccess=()=>{resolve(read.result.filter(record=>record.item?.csvRow).map(record=>({base:record.item.job.baseId,barcode:record.item.job.barcode,match:record.item.csvRow.labelMatch})));db.close();};
      read.onerror=()=>reject(read.error);
    };
    opening.onerror=()=>reject(opening.error);
  }));
  expect(records).toHaveLength(4);
  expect(records.every(record=>record.base==="a".repeat(32))).toBe(true);
  for(const record of records) {
    expect(record.match.barcode).toBe(record.barcode);
    expect(record.match.labels).toHaveLength(record.barcode===codes[2]?0:1);
    if(record.match.labels.length) expect(record.match.labels[0]).toMatchObject({importId:header.id,revision:header.revision});
  }
  let pdfReads=0;
  page.on("request",request=>{if(request.url().includes("/__e2e/uploads/"))pdfReads++;});
  await page.reload();
  await page.getByRole("button",{name:"Planilha e CSV",exact:true}).click();
  await page.getByRole("button",{name:"Visualizar planilha importada",exact:true}).click();
  const review=page.getByRole("dialog",{name:"Planilha dos pedidos importados",exact:true});
  await expect(review.getByRole("cell").filter({hasText:/^Etiqueta vinculada/})).toHaveCount(3);
  expect(pdfReads).toBe(0);
});

test("recupera rastreios das etiquetas antigas sem novo upload nem sobrescrever produtos corrigidos",async({page})=>{
  const store=randomUUID(),prefix="/__e2e/label-api/"+store,code="BR123456789012A";
  await page.route("**/archive/upload/pages",async route=>{
    const body=route.request().postDataJSON();
    for(const page of body.pages)page.label={products:[],parserVersion:1,issue:"Leitura incompleta"};
    await route.continue({postData:JSON.stringify(body)});
  });
  // Preserve the intentionally outdated fixture until manual identification is recorded.
  let pdfReads=0, notifyDuringRecovery=false;
  await page.route("**/__e2e/uploads/*",async route=>{
    pdfReads++;
    if(notifyDuringRecovery) await page.evaluate(()=>window.dispatchEvent(new Event("gb:workshop-label-matches-refresh")));
    await route.fulfill({status:503,body:""});
  });
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"antigo.pdf",mimeType:"application/pdf",buffer:await makeLabels([{tracking:code,rows:[["010","Planner",1]]}]),
  });
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  const [header]=await (await page.request.post(prefix+"/archive/list",{data:{}})).json();
  const ref={id:header.id,revision:header.revision};
  expect((await page.request.post(prefix+"/archive/identify",{data:{...ref,number:1,products:[{sku:"MANUAL",description:"Correção preservada",variation:"Rosa"}]}})).ok()).toBe(true);
  const readsBeforeCsv=pdfReads;
  await page.goto("/__e2e/staff-pdf?resume&label-store="+store);
  await page.getByRole("button",{name:"Planilha e CSV",exact:true}).click();
  await page.getByLabel("Arquivo CSV",{exact:true}).setInputFiles({name:"pedidos.csv",mimeType:"text/csv",buffer:Buffer.from(`modelo,nome,barcode\nKit de teste,Ana,${code}`)});
  const matches=page.getByRole("region",{name:"Correspondência de etiquetas",exact:true});
  await expect(matches).toContainText("0 de 1 pedido(s) com etiqueta localizada");
  await expect(page.getByText("Nenhuma etiqueta localizada",{exact:true})).toBeVisible();
  expect(pdfReads).toBe(readsBeforeCsv);
  notifyDuringRecovery=true;
  await matches.getByRole("button",{name:"Atualizar vínculos com etiquetas",exact:true}).click();
  await expect(matches.getByRole("alert")).toContainText("1 etiqueta(s) não puderam ser consultadas");
  await expect(page.getByText("Consulta de etiquetas incompleta",{exact:true})).toBeVisible();
  await page.unroute("**/__e2e/uploads/*");
  await matches.getByRole("button",{name:"Atualizar vínculos com etiquetas",exact:true}).click();
  await expect(matches).toContainText("1 de 1 pedido(s) com etiqueta localizada");
  const {pages}=await (await page.request.post(prefix+"/archive/read",{data:{...ref,after:0}})).json();
  expect(pages[0].products[0].sku).toBe("MANUAL");
  expect(pages[0].products[0].description).toBe("Correção preservada");
  expect(pages[0].products[0].variation).toBe("Rosa");
  expect(pages[0].tracking.barcode).toBe(code);
});

test("XLSX localiza a etiqueta ao importar e mantém o mesmo vínculo nas cópias por quantidade",async({page})=>{
  const store=randomUUID(),code="001234567890";
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await page.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"rastreio-com-zeros.pdf",mimeType:"application/pdf",buffer:await makeLabels([{tracking:code,rows:[["010","Planner",1]]}]),
  });
  await expect(page.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const values=[["Pedido","SKU","Número de Rastreio","Qtd. do Produto"],["001","Kit de teste",code,"2"]];
  const sheet=values.map((row,i)=>`<row r="${i+1}">${row.map((value,j)=>`<c r="${String.fromCharCode(65+j)}${i+1}" t="inlineStr"><is><t>${value}</t></is></c>`).join("")}</row>`).join("");
  const bytes=zipSync({
    "xl/workbook.xml":strToU8(`<workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Dados" r:id="s1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels":strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml":strToU8(`<worksheet xmlns="${ns}"><dimension ref="A1:D2"/><sheetData>${sheet}</sheetData></worksheet>`),
  });
  await page.goto("/__e2e/staff-pdf?resume&label-store="+store);
  await page.getByRole("button",{name:"Planilha e CSV",exact:true}).click();
  await page.getByLabel("Arquivo XLSX",{exact:true}).setInputFiles({name:"pedidos.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from(bytes)});
  await expect(page.getByRole("region",{name:"Correspondência de etiquetas",exact:true})).toContainText("1 de 1 registro(s) com etiqueta localizada");
  await page.getByRole("button",{name:"Converter e revisar pedidos",exact:true}).click();
  await expect(page.getByRole("region",{name:"Correspondência de etiquetas",exact:true})).toContainText("2 de 2 pedido(s) com etiqueta localizada");
  await expect(page.getByText("rastreio-com-zeros.pdf · página 1",{exact:true})).toHaveCount(2);
  for(const n of [2,3])await expect(page.getByLabel("Rastreio do registro "+n,{exact:true})).toHaveValue(code);
});

test("configura retenção, encerra e protege a semana, mantém histórico e reaproveita vínculos na próxima importação",async({page})=>{
  const store=randomUUID(),url="/__e2e/imported-labels?resume&label-admin&label-store="+store;
  await page.goto(url);
  const pane=page.getByRole("region",{name:"Importação de etiquetas",exact:true});
  const controls=pane.locator("details").filter({has:page.locator("summary").filter({hasText:/^Retenção e limpeza/})});
  await controls.locator("summary").first().click();
  await expect(controls.getByLabel("Retenção das etiquetas (dias)",{exact:true})).toHaveValue("30");
  await controls.getByLabel("Retenção das etiquetas (dias)",{exact:true}).fill("45");
  await controls.getByRole("button",{name:"Salvar retenção",exact:true}).click();
  let confirm=page.getByRole("alertdialog");
  await expect(confirm).toContainText("45 dias após o encerramento");
  await confirm.getByRole("button",{name:"Confirmar retenção",exact:true}).click();
  await expect(controls.locator("summary").first()).toContainText("45 dias");
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"semana-1.pdf",mimeType:"application/pdf",buffer:await makeLabels([{tracking:"BR123456789012A",rows:[["010","Planner",1,"Rosa"]]}]),
  });
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByLabel("Nome da categoria").fill("Planners");
  await pressCreateCategory(pane);
  await pane.getByRole("article").getByLabel("Categoria do produto").selectOption({label:"Planners"});
  await pane.getByRole("article").getByRole("button",{name:"Confirmar categoria",exact:true}).click();
  const links=pane.locator("details").filter({has:page.locator("summary").filter({hasText:"Vínculos com bases"})});
  await links.locator(":scope > summary").click();
  await links.getByRole("button",{name:"Selecionar base",exact:true}).click();
  await page.getByRole("dialog",{name:"Escolher base do produto",exact:true}).getByRole("button",{name:"Kit de teste.pdf",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Salvar vínculo",exact:true}).click();
  await expect(links.locator("code")).toHaveText("a".repeat(32));
  await controls.getByRole("button",{name:"Encerrar semana",exact:true}).click();
  confirm=page.getByRole("alertdialog");
  await expect(confirm).toContainText("retenção começa agora");
  await confirm.getByRole("button",{name:"Confirmar alteração",exact:true}).click();
  await expect(controls.getByRole("region",{name:"Situação da semana",exact:true})).toContainText("Semana encerrada");
  await controls.getByRole("button",{name:"Manter este arquivo",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar alteração",exact:true}).click();
  await expect(controls.getByRole("button",{name:"Desativar proteção",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.reload();
  await controls.locator("summary").first().click();
  await expect(controls.getByLabel("Retenção das etiquetas (dias)",{exact:true})).toHaveValue("45");
  await expect(controls.getByRole("region",{name:"Situação da semana",exact:true})).toContainText("Arquivo protegido");
  await controls.getByRole("button",{name:"Reabrir semana",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar alteração",exact:true}).click();
  await expect(controls.getByRole("button",{name:"Encerrar semana",exact:true})).toBeVisible();
  // Manual removal remains explicit and leaves the light history and product directories.
  await pane.getByRole("button",{name:"Excluir etiquetas do arquivo",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar exclusão",exact:true}).click();
  await expect(pane.getByLabel("PDF em revisão",{exact:true})).toHaveCount(0);
  await controls.getByText("Histórico de arquivos removidos",{exact:true}).click();
  await expect(controls.getByRole("listitem")).toContainText("semana-1.pdf");
  await expect(controls.getByRole("listitem")).toContainText("Exclusão manual");
  await pane.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"semana-2.pdf",mimeType:"application/pdf",buffer:await makeLabels([{tracking:"BR123456789012B",rows:[["010","Planner",1,"Rosa"]]}]),
  });
  await expect(pane.getByText(/Faltam categorias/)).toHaveCount(0);
  await links.locator(":scope > summary").click();
  await expect(links.locator("code")).toHaveText("a".repeat(32));
  await expect(controls.getByRole("region",{name:"Situação da semana",exact:true})).toContainText("Semana aberta");
});

test("funcionários podem encerrar e proteger arquivos e consultam a política sem alterar a retenção geral",async({page})=>{
  await page.goto("/__e2e/imported-labels?resume&label-store="+randomUUID());
  const controls=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^Retenção e limpeza/})});
  await controls.locator("summary").first().click();
  await expect(controls.getByText("Retenção atual: 30 dias.",{exact:false})).toBeVisible();
  await expect(controls.getByRole("button",{name:"Salvar retenção",exact:true})).toHaveCount(0);
});

test("exclusão individual responde em menos de 5 segundos em 252 etiquetas sem reconstruir nem reler a importação",async({page})=>{
  const store=randomUUID(),prefix="/__e2e/label-api/"+store;
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  const pane=page.getByRole("region",{name:"Importação de etiquetas",exact:true});
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"semana-252.pdf",mimeType:"application/pdf",buffer:await makeLabels(Array.from({length:252},(_,i)=>({
      tracking:"BR"+String(i).padStart(12,"0")+"A",rows:[[i===0?"REMOVER":"MANTER","Planner",1]],
    }))),
  });
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled({timeout:60000});
  const bindings=pane.locator("details").filter({has:page.locator("summary").filter({hasText:"Vínculos com bases"})});
  await bindings.locator(":scope > summary").click();
  await expect(bindings.getByRole("button",{name:"Atualizar bases e vínculos",exact:true})).toBeEnabled();
  await pane.getByText("Conferir etiquetas (252)",{exact:true}).click();
  const first=pane.getByRole("listitem").filter({has:page.getByText("Página 1",{exact:true})});
  let exports=0,reads=0,lookups=0;
  const excludeRoute="**/archive/exclude",exportRoute="**/archive/export";
  let releaseExports!:()=>void;
  const heldExports=new Promise<void>(resolve=>{releaseExports=resolve;});
  await page.route(exportRoute,async route=>{
    exports++;
    await heldExports;
    await route.fulfill({status:503,contentType:"application/json",body:'{"error":"PDF temporariamente indisponível"}'});
  });
  await page.route(excludeRoute,async route=>{
    await new Promise(resolve=>setTimeout(resolve,300)); // Simulated network latency.
    await route.continue();
  });
  page.on("request",request=>{
    if(/\/archive\/(?:list|read)$/.test(request.url()))reads++;
    if(request.url().endsWith("/base-bindings/lookup"))lookups++;
  });
  try {
    await first.getByRole("button",{name:"Excluir etiqueta",exact:true}).click();
    const started=performance.now();
    await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar exclusão",exact:true}).click();
    await expect(first).toHaveCount(0,{timeout:1000});
    const visual=performance.now()-started;
    await expect(pane.getByRole("status").filter({hasText:/^Etiquetas excluídas/})).toBeVisible({timeout:5000});
    await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
    const persisted=performance.now()-started;
    expect(visual).toBeLessThan(1000);
    expect(persisted).toBeLessThan(5000);
    expect(exports).toBe(0);
    expect(reads).toBe(0);
    expect(lookups).toBe(0);
    await expect(pane.getByText("Conferir etiquetas (251)",{exact:true})).toBeVisible();
    await expect(pane.getByRole("region",{name:"PDF de etiquetas excluídas",exact:true})).toContainText("1 etiqueta(s)");
    const [header]=await (await page.request.post(prefix+"/archive/list",{data:{}})).json();
    expect(header.excludedCount).toBe(1);
    const {pages}=await (await page.request.post(prefix+"/archive/read",{data:{id:header.id,revision:header.revision,after:0}})).json();
    expect(pages[0].excluded).toBe(true);
    console.info(`252 etiquetas: atualização visual ${Math.round(visual)} ms; exclusão confirmada ${Math.round(persisted)} ms; nenhum PDF reconstruído.`);
  }finally{
    releaseExports();
    await page.unroute(exportRoute);
    await page.unroute(excludeRoute);
  }
});

test("uma falha na exclusão restaura a etiqueta e permite tentar novamente sem reconstruir o lote",async({page})=>{
  await page.goto("/__e2e/imported-labels?resume&label-store="+randomUUID());
  const pane=page.getByRole("region",{name:"Importação de etiquetas",exact:true});
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"retomar.pdf",mimeType:"application/pdf",buffer:await makeLabels([
      {tracking:"BR123456789012A",rows:[["A","Planner",1]]},
      {tracking:"BR123456789012B",rows:[["B","Planner",1]]},
    ]),
  });
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByText("Conferir etiquetas (2)",{exact:true}).click();
  const first=pane.getByRole("listitem").filter({has:page.getByText("Página 1",{exact:true})});
  await page.route("**/archive/exclude",async route=>{
    await new Promise(resolve=>setTimeout(resolve,200));
    await route.fulfill({status:503,contentType:"application/json",body:'{"error":"Tente novamente"}'});
  });
  await first.getByRole("button",{name:"Excluir etiqueta",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar exclusão",exact:true}).click();
  await expect(pane.getByRole("alert")).toBeVisible();
  await expect(first).toBeVisible();
  await expect(pane.getByRole("region",{name:"PDF de etiquetas excluídas",exact:true})).toContainText("0 etiqueta(s)");
  await page.unroute("**/archive/exclude");
  await expect(first.getByRole("button",{name:"Excluir etiqueta",exact:true})).toBeEnabled();
  await first.getByRole("button",{name:"Excluir etiqueta",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar exclusão",exact:true}).click();
  await expect(first).toHaveCount(0);
  await expect(pane.getByRole("status").filter({hasText:/^Etiquetas excluídas/})).toBeVisible();
  await page.reload();
  await expect(pane.getByText("Conferir etiquetas (1)",{exact:true})).toBeVisible();
});

test("a exclusão rápida concilia cancelamentos feitos por outra pessoa sem gerar PDFs",async({page})=>{
  const store=randomUUID(),prefix="/__e2e/label-api/"+store;
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  const pane=page.getByRole("region",{name:"Importação de etiquetas",exact:true});
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles({
    name:"equipe.pdf",mimeType:"application/pdf",buffer:await makeLabels(Array.from({length:3},(_,i)=>({
      tracking:"BR123456789012"+String.fromCharCode(65+i),rows:[["P"+i,"Planner",1]],
    }))),
  });
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByText("Conferir etiquetas (3)",{exact:true}).click();
  const [header]=await (await page.request.post(prefix+"/archive/list",{data:{}})).json();
  // Another employee excluded both pages in one transaction. The version equals the optimistic
  // version of our idempotent removal of page 1; the count must still trigger reconciliation.
  expect((await page.request.post(prefix+"/archive/exclude",{data:{id:header.id,revision:header.revision,numbers:[1,2]}})).ok()).toBe(true);
  const first=pane.getByRole("listitem").filter({has:page.getByText("Página 1",{exact:true})});
  await first.getByRole("button",{name:"Excluir etiqueta",exact:true}).click();
  await page.getByRole("alertdialog").getByRole("button",{name:"Confirmar exclusão",exact:true}).click();
  await expect(pane.getByText("Conferir etiquetas (1)",{exact:true})).toBeVisible();
  await expect(pane.getByRole("listitem").filter({has:page.getByText("Página 2",{exact:true})})).toHaveCount(0);
  await expect(pane.getByRole("listitem").filter({has:page.getByText("Página 3",{exact:true})})).toBeVisible();
});

test("relê todos os PDFs ativos de uma vez, preserva excluídos, vínculos e continua após falha", async ({page}) => {
  test.setTimeout(180000);
  const store=randomUUID(), prefix="/__e2e/label-api/"+store;
  const cat=await (await page.request.post(prefix+"/create",{data:{name:"Planners"}})).json();
  const key=createHash("sha256").update(JSON.stringify(["sku","010"])).digest("hex");
  expect((await page.request.post(prefix+"/assign",{data:{key,categoryId:cat.id}})).ok()).toBe(true);
  await page.goto("/__e2e/imported-labels?resume&label-store="+store);
  const pane=page.getByRole("region",{name:"Importação de etiquetas"});
  let uploads=0;
  const batches: {id:string;numbers:number[]}[]=[];
  await page.route("**/archive/upload/pages", async route=>{
    uploads++;
    const body=route.request().postDataJSON();
    for(const page of body.pages) {
      for(const product of page.label.products) delete product.quantity;
      page.label.warning="Quantidade não confirmada";
    }
    await route.continue({postData:JSON.stringify(body)});
  });
  const files=[
    {name:"hoje.pdf",mimeType:"application/pdf",buffer:await makeLabels(Array.from({length:14},(_,i)=>({tracking:"BR1234567890"+String(i).padStart(2,"0")+"A",rows:[["010","Planner",i+1,"Rosa"]]})))},
    {name:"amanha.pdf",mimeType:"application/pdf",buffer:await makeLabels([
      {tracking:"BR123456789080A",rows:[["010","Planner",2,"Rosa"]]},
      {tracking:"BR123456789081A",rows:[["010","Planner","?","Rosa"]]},
    ])},
    {name:"encerrado.pdf",mimeType:"application/pdf",buffer:await makeLabels([{tracking:"BR123456789099A",rows:[["010","Planner",5,"Rosa"]]}])},
  ];
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  await pane.getByLabel("PDFs de etiquetas",{exact:true}).setInputFiles(files);
  await expect(pane.getByLabel("PDF em revisão").locator("option")).toHaveCount(3);
  await expect(pane.getByLabel("PDFs de etiquetas",{exact:true})).toBeEnabled();
  const headers=await (await page.request.post(prefix+"/archive/list",{data:{}})).json();
  const today=headers.find(h=>h.name==="hoje.pdf"), tomorrow=headers.find(h=>h.name==="amanha.pdf"), closed=headers.find(h=>h.name==="encerrado.pdf");
  const ref=h=>({id:h.id,revision:h.revision});
  expect((await page.request.post(prefix+"/archive/exclude",{data:{...ref(today),numbers:[1]}})).ok()).toBe(true);
  expect((await page.request.post(prefix+"/archive/lifecycle",{data:{...ref(closed),expectedVersion:0,closed:true}})).ok()).toBe(true);
  for(const h of [today,tomorrow]) expect((await page.request.post(prefix+"/archive/confirm",{data:ref(h)})).ok()).toBe(true);
  await pane.getByRole("button",{name:"Atualizar importações e categorias",exact:true}).click();
  await pane.getByLabel("PDF em revisão").selectOption(today.id);
  const bulk=pane.getByRole("button",{name:"Reler quantidades de todas as etiquetas (15)",exact:true});
  await expect(bulk).toBeEnabled();
  page.on("request",req=>{
    if(req.url().endsWith("/archive/reparse")) {
      const body=req.postDataJSON(); batches.push({id:body.id,numbers:body.pages.map(p=>p.number)});
    }
  });
  const failing="**/__e2e/uploads/*"+today.revision+"-2.pdf";
  await page.route(failing,route=>route.fulfill({status:503,body:""}));
  const uploadsBefore=uploads;
  await bulk.click();
  await expect(pane.getByRole("status").filter({hasText:"Releitura concluída"})).toContainText("13 quantidade(s) confirmada(s) · 1 pendente(s) · 2 PDF(s)", {timeout:60000});
  await expect(pane.getByRole("alert")).toContainText("Não foi possível reler 1 etiqueta(s)");
  expect(batches.flatMap(b=>b.numbers)).toHaveLength(14);
  expect(batches.every(b=>b.numbers.length<=12 && b.id!==closed.id)).toBe(true);
  expect(batches.filter(b=>b.id===today.id).flatMap(b=>b.numbers)).not.toContain(1);
  expect(uploads).toBe(uploadsBefore);
  const read=async h=>(await (await page.request.post(prefix+"/archive/read",{data:{...ref(h),after:0}})).json()).pages;
  const first=await read(today);
  expect(first[0].excluded).toBe(true); expect(first[0].products[0].quantity).toBeUndefined();
  expect(first[1].products[0].quantity).toBeUndefined();
  expect(first[2].products[0].quantity).toBe(3);
  expect(first[2].products[0].key).toBe(key);
  expect(first[2].tracking.barcode).toBe("BR123456789002A");
  const next=await read(tomorrow);
  expect(next[0].products[0].quantity).toBe(2); expect(next[1].warning).toBeTruthy();
  expect((await read(closed))[0].products[0].quantity).toBeUndefined();
  const after=await (await page.request.post(prefix+"/archive/list",{data:{}})).json();
  expect(after.find(h=>h.id===today.id).confirmed).toBe(true);
  expect(after.find(h=>h.id===tomorrow.id).confirmed).toBe(true);
  await page.unroute(failing);
  await bulk.click();
  await expect(pane.getByRole("status").filter({hasText:"Releitura concluída"})).toContainText("14 quantidade(s) confirmada(s) · 1 pendente(s)", {timeout:60000});
  await expect(pane.getByRole("alert")).toHaveCount(0);
  expect((await read(today))[1].products[0].quantity).toBe(2);
  expect(uploads).toBe(uploadsBefore);
});
