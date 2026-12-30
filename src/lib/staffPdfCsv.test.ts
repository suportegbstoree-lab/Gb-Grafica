import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeStaffPdfCsv,
  defaultStaffPdfCsvColumns,
  createStaffSkuMatcher,
  expandStaffPdfQuantities,
  formatStaffPdfPersonName,
  staffOrderColumn,
  staffSheetColumn,
  staffPdfQuantityColumn,
  staffPdfMarketplaceColumn,
  staffPdfBarcodeColumn,
  staffPdfVariationColumn,
  staffPdfDeadlineColumn,
  staffPdfObservationColumn,
  parseStaffPdfCsv,
  readStaffPdfCsv,
  resolveStaffPdfCsvModel,
} from "./staffPdfCsv.js";
import { staffPdfMarketplace } from "./staffPdfMarketplace.js";
import { selectedColumnsCsv } from "./spreadsheetCsv.js";
import { defaultPdfLayout, type StaffPdfBase } from "./staffPdf.js";

test("personal names use title case while preserving accents, particles and separators", () => {
  assert.equal(formatStaffPdfPersonName("TESTE NOME"), "Teste Nome");
  assert.equal(formatStaffPdfPersonName("  ÉRICA DA SILVA\nANA-CLARA D'ÁVILA"), "  Érica da Silva\nAna-Clara D'Ávila");
  assert.equal(formatStaffPdfPersonName("mArIa dOS sANTOs"), "Maria dos Santos");
  assert.equal(formatStaffPdfPersonName(""), "");
});

test("the office CSV accepts its desktop header, quoted delimiters and multiline names", () => {
  const csv =
    '\ufeffpedido_plataforma,barcode,af_clean,base,nome,prazo_envio\r\n00123,999,Ignorar,Teste,"Ana, \"\"Nina\"\"\nMaria",2026-10-10\r\n';
  const [header, row] = parseStaffPdfCsv(csv);
  assert.deepEqual(defaultStaffPdfCsvColumns(header), {
    reference: 0,
    template: 3,
    text: 4,
    marketplace: -1,
  });
  assert.equal(defaultStaffPdfCsvColumns(["af_clean", "nome"]).template, 0);
  assert.equal(row[0], "00123");
  assert.equal(row[4], 'Ana, "Nina"\nMaria');
  assert.deepEqual(
    parseStaffPdfCsv('"Nome";"Modelo"\r\n"Ana";"Kit"\r\n', ";"),
    [
      ["Nome", "Modelo"],
      ["Ana", "Kit"],
    ],
  );
  assert.throws(() => parseStaffPdfCsv('Nome;Modelo\n"Ana;Kit', ";"), /aspas/);
});

test("CSV resolves the longest whole-word model prefix with or without a name option", () => {
  const bases: StaffPdfBase[] = [
    { id: "generic", name: "Livro Receitas.pdf", pageCount: 2, revision: "v1", pages: [] },
    { id: "lemon", name: "Livro Receitas limão.pdf", pageCount: 2, revision: "v1", pages: [] },
    { id: "sicilian", name: "Livro Receitas Limão Siciliano.pdf", pageCount: 2, revision: "v1", pages: [] },
  ];
  const layouts = [
    { id: "generic", name: "Livro Receitas_template", revision: "v1", layout: defaultPdfLayout() },
    { id: "lemon", name: "livro Receitas limao_template", revision: "v1", layout: defaultPdfLayout() },
    { id: "sicilian", name: "Livro Receitas Limão Siciliano_template", revision: "v1", layout: defaultPdfLayout() },
  ];
  for (const label of [
    "livro de receita limao COM NOME",
    "LIVRO DE RECEITA LIMÃO sem nome",
    "Livro Receitas limão.pdf",
    "Livro de Receita Limão - Personalizado SEM NOME",
  ]) {
    assert.deepEqual(resolveStaffPdfCsvModel(label, bases, layouts), {
      baseId: "lemon",
      layoutId: "lemon",
    });
  }
  assert.deepEqual(
    resolveStaffPdfCsvModel("livro de receita limao siciliano COM NOME", bases, layouts),
    { baseId: "sicilian", layoutId: "sicilian" },
  );
  assert.equal(resolveStaffPdfCsvModel("kit livro de receita limao COM NOME", bases, layouts), undefined);
  assert.equal(resolveStaffPdfCsvModel("livro de receita limaozinho", [bases[1]], layouts), undefined);
  assert.equal(
    resolveStaffPdfCsvModel("livro de receita limao SEM NOME", [
      ...bases, { ...bases[1], name: "Livro da Receita Limão.pdf", id: "duplicate" },
    ], layouts),
    undefined,
  );
});

test("CSV model association honors four-page templates and leaves ambiguous bases for review", () => {
  const base: StaffPdfBase = {
    id: "base",
    name: "Álbum Floral.pdf",
    pageCount: 4,
    revision: "rev",
    pages: [],
    source: "internal",
  };
  const layouts = [
    {
      id: "portrait",
      name: "Álbum Floral_template",
      revision: "v1",
      layout: defaultPdfLayout(),
    },
    {
      id: "kit",
      name: "Álbum Floral_template__4p",
      revision: "v1",
      layout: defaultPdfLayout(),
    },
  ];
  assert.deepEqual(
    resolveStaffPdfCsvModel("ALBUM_FLORAL_template__4p", [base], layouts),
    { baseId: "base", layoutId: "kit" },
  );
  assert.equal(
    resolveStaffPdfCsvModel(
      "album floral",
      [base, { ...base, id: "another" }],
      layouts,
    ),
    undefined,
  );
  assert.equal(
    resolveStaffPdfCsvModel("Desconhecido", [base], layouts),
    undefined,
  );
});

test("CSV retains blank cells and expands each quantity into independent unit rows", () => {
  const input = [
    ["001", "0001", "Floral azul", "", "2.0"],
    ["001", "0001", "Floral rosa", "", "1.0"],
    ["002", "0002", "Floral azul", "", "2,00"],
    ["003", "0003", "Floral azul", "", ""],
  ];
  const headers = ["pedido_plataforma", "barcode", "af_clean", "nome", "Qtd. do Produto"];
  const rows = expandStaffPdfQuantities(input, staffPdfQuantityColumn(headers));
  const csv = selectedColumnsCsv(rows, [0, 1, 2, 3, 4], ",");
  assert.deepEqual(parseStaffPdfCsv(csv), [
    ["001", "0001", "Floral azul", "", "1"],
    ["001", "0001", "Floral azul", "", "1"],
    ["001", "0001", "Floral rosa", "", "1.0"],
    ["002", "0002", "Floral azul", "", "1"],
    ["002", "0002", "Floral azul", "", "1"],
    ["003", "0003", "Floral azul", "", ""],
  ]);
  rows[0][3] = "Ana";
  assert.equal(rows[1][3], "");
  assert.equal(input[0][4], "2.0");
  assert.throws(() => expandStaffPdfQuantities([["1.5"]], 0), /quantidade inteira/);
  assert.throws(() => expandStaffPdfQuantities([["10001"]], 0), /10.000 registros/);
  assert.deepEqual(parseStaffPdfCsv("A,B,C\n,,\n1,,3\n"), [
    ["A", "B", "C"],
    ["", "", ""],
    ["1", "", "3"],
  ]);
});

test("staff workbook mapping uses explicit letters or headers and cleans SKUs against known molds", () => {
  const headers = ["Nº de Pedido da Plataforma", "SKU", "Notas do Comprador"];
  assert.equal(staffSheetColumn("B", headers.length, headers), 1);
  assert.equal(
    staffSheetColumn("notas do comprador", headers.length, headers),
    2,
  );
  assert.equal(staffSheetColumn("AF", 32, []), 31);
  assert.equal(staffSheetColumn("AF", 31, []), -1);
  assert.equal(staffOrderColumn(headers), 0);
  assert.equal(staffOrderColumn(["Nº de Rastreio"]), -1);
  const match = createStaffSkuMatcher([
    {
      id: "a",
      name: "Floral_template",
      revision: "v1",
      layout: defaultPdfLayout(),
    },
    {
      id: "b",
      name: "Floral Xadrez_template__4p",
      revision: "v1",
      layout: defaultPdfLayout(),
    },
  ]);
  assert.equal(match("KIT-Floral Xadrez-A5"), "Floral Xadrez");
  assert.equal(match("Floral Xadrez SEM NOME"), "Floral Xadrez SEM NOME");
  assert.equal(match("Desconhecido"), "Desconhecido");
});

test("CSV supports two explicitly named molds associated with one PDF", () => {
  const base: StaffPdfBase = {
    id: "base",
    name: "Floral.pdf",
    pageCount: 4,
    revision: "rev",
    pages: [],
  };
  const layout = { ...defaultPdfLayout(), base_pdf_name: "Floral.pdf" };
  const layouts = [
    { id: "a", name: "Floral Nome em Cima", revision: "v1", layout },
    { id: "b", name: "Floral Nome embaixo", revision: "v1", layout },
  ];
  assert.equal(
    resolveStaffPdfCsvModel(layouts[0].name, [base], layouts)?.layoutId,
    "a",
  );
  assert.equal(
    resolveStaffPdfCsvModel(layouts[1].name, [base], layouts)?.layoutId,
    "b",
  );
});

test("explicit base association disambiguates identical PDF names in different categories", () => {
  const a: StaffPdfBase = {
    id: "a",
    name: "Kit.pdf",
    category: "Cadernetas",
    revision: "a",
    pageCount: 2,
    pages: [],
  };
  const b = { ...a, id: "b", category: "Agendas" };
  const layouts = [
    {
      id: "x",
      name: "Caderneta Personalizada",
      revision: "x",
      layout: { ...defaultPdfLayout(), base_pdf_name: "Kit.pdf", base_id: "a" },
    },
    {
      id: "y",
      name: "Agenda Personalizada",
      revision: "y",
      layout: { ...defaultPdfLayout(), base_pdf_name: "Kit.pdf", base_id: "b" },
    },
  ];
  assert.equal(
    resolveStaffPdfCsvModel(layouts[0].name, [a, b], layouts)?.baseId,
    "a",
  );
  assert.equal(
    resolveStaffPdfCsvModel(layouts[1].name, [a, b], layouts)?.baseId,
    "b",
  );
});

test("marketplace detection accepts decorated names and leaves missing or ambiguous values for review", () => {
  for (const text of ["Loja TIKTOKSHOPBR 002", " canal: Tík_Tók Shop ", "Tik.Tok-Shop BR", "TikTokShopBrasil"])
    assert.equal(staffPdfMarketplace(text), "tiktok");
  for (const text of ["SP | SHOPEE - Vendas", "ShopeeBR #01", "plataforma:shópee_brasil", "ShopeeBrasil"])
    assert.equal(staffPdfMarketplace(text), "shopee");
  for (const text of ["", "01045", "TikTok Shop / Shopee", "mistiktok", "shopeeoutlet"])
    assert.equal(staffPdfMarketplace(text), undefined);
  assert.equal(defaultStaffPdfCsvColumns(["nome", "Canal de vendas"]).marketplace, 1);
  assert.equal(defaultStaffPdfCsvColumns(["Nº do pedido da plataforma"]).marketplace, -1);
});

test("UpSeller marketplaces use Plataformas and discard a previously selected fiscal Origem*", () => {
  const headers = ["Nº de Pedido da Plataforma", "Plataformas", "SKU", "Origem*"];
  assert.equal(staffPdfMarketplaceColumn(headers), 1);
  assert.equal(staffPdfMarketplaceColumn(headers, 3), 1);
  assert.equal(staffPdfMarketplaceColumn(["Nome", "Origem*"]), -1);
  assert.equal(staffPdfMarketplaceColumn(["origem", "Plataformas"], 0), 1);
  assert.equal(staffPdfMarketplaceColumn(["nome", "origem"]), 1);
});


test("XLSX mapping tolerates absent cells without shifting columns or treating fiscal origin as marketplace", () => {
  const headers = new Array<string>(11);
  headers[0] = "Nome";
  headers[1] = "Nº de Pedido da Plataforma";
  headers[2] = "Modelo do SKU";
  headers[4] = "Prazo de Envio";
  headers[5] = "Qtd. do Produto";
  headers[6] = "Conta da loja";
  headers[7] = "Plataformas";
  headers[8] = "Origem*";
  headers[10] = "Variação";
  assert.equal(staffPdfMarketplaceColumn(headers), 7);
  assert.equal(staffPdfVariationColumn(headers), 10);
  assert.equal(staffPdfBarcodeColumn(headers), -1);
  assert.equal(staffPdfDeadlineColumn(headers), 4);
  assert.equal(staffPdfObservationColumn(headers), -1);
  assert.equal(staffPdfQuantityColumn(headers), 5);
  assert.equal(staffSheetColumn("Modelo do SKU", headers.length, headers), 2);
  assert.equal(staffSheetColumn("Conta da loja", headers.length, headers), 6);
  assert.equal(staffSheetColumn("D", headers.length, headers), 3);
});


test('detecção do separador não falha quando aspas aparecem depois da amostra inicial', () => {
  const rows = ['pedido_plataforma;origem,af_clean', ...Array.from({ length: 12 }, (_, i) => `${i};Shopee,Floral`), '"final;Shopee","Floral, azul"'];
  const parsed = readStaffPdfCsv(rows.join('\r\n'));
  assert.equal(parsed.separator, ','); assert.deepEqual(parsed.rows.at(-1), ['final;Shopee', 'Floral, azul']);
});


test('CSV exportado pelo sistema reabre com todos os separadores, aspas, quebras de linha e códigos literais', () => {
  const rows = [['pedido_plataforma', 'barcode', 'af_clean', 'nome'], ['0001', '0000123', 'Floral; \"Azul\"', 'Érica, Ana\r\nMaria'], ['0002', '9998831330000000', 'Pet|Felino', 'D’Ávila\tSilva']];
  for (const separator of [',', ';', '\t', '|']) {
    const csv = selectedColumnsCsv(rows, [0, 1, 2, 3], separator);
    assert.deepEqual(parseStaffPdfCsv(csv), rows);
    assert.deepEqual(parseStaffPdfCsv(decodeStaffPdfCsv(new TextEncoder().encode(csv))), rows);
  }
});

test('leitura aceita CSV do Excel em UTF-16 com BOM e Windows-1252 sem perder acentos e zeros', () => {
  const text = selectedColumnsCsv([['pedido', 'nome'], ['0001', 'Érica']], [0, 1], ',');
  const le = Buffer.from(text, 'utf16le'), be = Buffer.from(le); be.swap16();
  for (const bytes of [le, be]) assert.deepEqual(parseStaffPdfCsv(decodeStaffPdfCsv(bytes)), [['pedido', 'nome'], ['0001', 'Érica']]);
  assert.deepEqual(parseStaffPdfCsv(decodeStaffPdfCsv(Buffer.from('pedido;nome\r\n0001;Érica', 'latin1'))), [['pedido', 'nome'], ['0001', 'Érica']]);
});

test('espaços após aspas são tolerados, conteúdo extra e aspas incompletas continuam sendo rejeitados', () => {
  assert.deepEqual(parseStaffPdfCsv('"pedido" ,"nome" \r\n"0001" ,"Ana" '), [['pedido', 'nome'], ['0001', 'Ana']]);
  assert.throws(() => parseStaffPdfCsv('pedido,nome\n0001,"Ana"extra'), /fora das aspas/);
  assert.throws(() => parseStaffPdfCsv('"pedido","nome"\n"0001","Ana'), /aspas de fechamento/);
});

test("identifica notas do comprador sem confundir com nome e observações internas", async () => {
  const { staffPdfBuyerNoteColumn } = await import("./staffPdfCsv");
  assert.equal(staffPdfBuyerNoteColumn(["Nome", "Observações", "Notas do Comprador"]), 2);
  assert.equal(staffPdfBuyerNoteColumn(["SKU", "Observação do Comprador"]), 1);
  assert.equal(staffPdfBuyerNoteColumn(["Nome", "Observações"]), 1);
  assert.equal(staffPdfBuyerNoteColumn(["Nome", "SKU"]), -1);
});

test('prazo de postagem reconhece cabeçalho de marketplace, datas brasileiras e seriais Excel', async () => {
  const { staffPdfDeadline, staffPdfDeadlineColumn } = await import('./staffPdfCsv.js');
  const expected = Date.UTC(2026, 11, 29);
  assert.equal(staffPdfDeadlineColumn(['SKU', 'Prazo de postagem']), 1);
  assert.equal(staffPdfDeadlineColumn(['SKU', 'Data limite para postagem']), 1);
  for (const value of ['29/12/2026 23:59', '29-12-2026', '29.12.2026', '2026-12-29T00:00:00Z', String((expected - Date.UTC(1899, 11, 30)) / 86400000) + '.75'])
    assert.equal(staffPdfDeadline(value), expected, value);
  for (const value of ['31/11/2026', '20261229', '12345', '', 'não informada'])
    assert.equal(staffPdfDeadline(value), undefined, value);
});
