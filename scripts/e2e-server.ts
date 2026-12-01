import { mountE2EWorkshopManual } from './e2e-workshop-manual.js';
import { mountE2EOperations } from './e2e-operations.js';
import { mountE2EWorkshopCheckout } from './e2e-workshop-checkout.js';
import { mountE2EWorkshopProduction } from './e2e-workshop-production.js';
import express from 'express';
import { memoryFirestore } from '../test/helpers/memoryFirestore.js';
import { staffLabelCategoryRouter } from '../src/server/staffLabelCategories.js';
import { createServer as createViteServer } from 'vite';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { guardLocalWebSocket, localNetworkMiddleware, localNetworkPolicy } from '../src/server/localServerSecurity.js';
import { previewEmailCampaign } from '../src/server/emailCampaignPreview.js';

process.env.VITE_E2E_MODE = 'true';
process.env.DISABLE_HMR = 'true';

const PORT = Number(process.env.E2E_PORT || 4173);
const HOST = '127.0.0.1';

async function startE2EServer() {
  const app = express();
  const server = createServer(app);
  const policy = localNetworkPolicy({}, true);
  app.use(localNetworkMiddleware(policy));
  guardLocalWebSocket(server, policy, true);
  app.disable('x-powered-by');
  const blobs = new Map<string, { bytes: Buffer; type: string }>();
  app.post('/__e2e/uploads/:id', express.raw({ type: '*/*', limit: '50mb' }), (req, res) => { blobs.set(req.params.id, { bytes: req.body, type: req.get('content-type') || 'image/png' }); res.json({ url: `/__e2e/uploads/${req.params.id}` }); });
  app.get('/__e2e/uploads/:id', (req, res) => { const blob = blobs.get(req.params.id); if (!blob) { res.sendStatus(404); return; } res.type(blob.type).send(blob.bytes); });
  app.use('/__e2e/label-api/:store/archive/upload', express.json({limit:'3mb'}));
  app.use(express.json({ limit: '100kb' }));
  const labelFixtures = new Map<string, express.Router>();
  app.use('/__e2e/label-api/:store', (req, res, next) => {
    const store = req.params.store;
    if (!labelFixtures.has(store)) {
      const { db } = memoryFirestore([
        ["_staffPdfBases/"+"a".repeat(32),{status:"ready",name:"Kit de teste.pdf"}],
        ["_staffPdfBases/"+"c".repeat(32),{status:"ready",name:"Base alternativa.pdf"}],
        ["_staffPdfBases/"+"d".repeat(32),{status:"ready",name:"Gatinha Branca.pdf",category:"Caderneta de saúde"}],
        ["_staffPdfBases/"+"e".repeat(32),{status:"ready",name:"Gatinha Rosa.pdf",category:"Caderneta de saúde"}],
      ]);
      const bucket = {
        file: (path: string) => {
          const id = store + "-" + path.replaceAll("/", "-");
          return {
            save: async (bytes: Buffer) => {
              if (blobs.has(id)) throw Object.assign(new Error("exists"),{code:412});
              blobs.set(id,{bytes,type:"application/pdf"});
            },
            download: async () => {
              const blob=blobs.get(id);
              if(!blob) throw Object.assign(new Error("missing"),{code:404});
              return [blob.bytes];
            },
            delete: async () => { blobs.delete(id); return [{}]; },
            getSignedUrl: async () => ["/__e2e/uploads/" + id],
          };
        },
      };
      labelFixtures.set(store, staffLabelCategoryRouter(() => db, () => bucket as any, async id=>{
        const base=(await db.collection("_staffPdfBases").doc(id).get()).data();
        if(base?.status!=="ready") throw Object.assign(new Error("Base não encontrada."),{status:404});
        return {id,...base} as any;
      }));
    }
    res.locals.user = { admin:req.get('x-e2e-label-admin')==='true',permissions: ['documents.generate'] };
    labelFixtures.get(store)!(req, res, next);
  });
  mountE2EWorkshopManual(app);
  mountE2EOperations(app);
  mountE2EWorkshopProduction(app);
  mountE2EWorkshopCheckout(app);
  process.env.EMAIL_BANNER_URL = `http://${HOST}:${PORT}/email/gb-grafica-banner.png`;
  app.post('/__e2e/email-preview', (request, response) => {
    try { response.json(previewEmailCampaign(request.body)); }
    catch (error) { response.status(Number((error as any)?.status) || 500).json({ error: error instanceof Error ? error.message : 'Não foi possível gerar a prévia.' }); }
  });

  app.get('/__e2e/health', (_request, response) => {
    response.json({ status: 'ok', mode: 'e2e' });
  });

  app.get('/__e2e/app-check', async (_request, response, next) => {
    try {
      const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
      const headers = config.headers.find((rule: { source: string }) => rule.source === '/(.*)').headers;
      const policy = headers.find((header: { key: string }) => header.key === 'Content-Security-Policy').value;
      response.setHeader('Content-Security-Policy', policy);
      response.type('html').send(await readFile(new URL('../e2e/fixtures/app-check.html', import.meta.url), 'utf8'));
    } catch (error) { next(error); }
  });

  app.get('/__e2e/pixel.png', (_request, response) => { response.type('image/png').send(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')); });
  app.get('/__e2e/email-csp', async (_request, response, next) => {
    try {
      const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
      const headers = config.headers.find((rule: { source: string }) => rule.source === '/(.*)').headers;
      response.setHeader('Content-Security-Policy', headers.find((header: { key: string }) => header.key === 'Content-Security-Policy').value);
      response.type('html').send('<!doctype html><html lang="pt-BR"><title>Prévia isolada</title><body><h1>Conferência de isolamento</h1></body></html>');
    } catch (error) { next(error); }
  });

  app.get('/__e2e/cover.png', async (_request, response, next) => {
    try { response.type('image/png').send(await readFile(new URL('../e2e/fixtures/editor-cover.png', import.meta.url))); }
    catch (error) { next(error); }
  });

  app.get('/__e2e/fonts/:file', async (request, response, next) => {
    if (!['editor-font.ttf', 'editor-font.otf'].includes(request.params.file)) { response.sendStatus(404); return; }
    try {
      response.type(request.params.file.endsWith('.ttf') ? 'font/ttf' : 'font/otf').send(await readFile(new URL(`../e2e/fixtures/${request.params.file}`, import.meta.url)));
    } catch (error) { next(error); }
  });

  app.post('/api/shipping-quote', (request, response) => {
    if (!/^\d{8}$/.test(String(request.body?.cep || ''))) {
      response.status(400).json({ error: 'Informe um CEP válido.' });
      return;
    }
    response.json({
      cep: String(request.body.cep),
      address: 'Rua dos Testes, Centro, Franca/SP',
      amount_cents: 1290,
      street: 'Rua dos Testes',
      neighborhood: 'Centro',
      city: 'Franca',
      state: 'SP',
      options: [
        { provider: 'melhor_envio', carrier_name: 'Correios', service_code: 'me:1', service_name: 'PAC', amount_cents: 1290, delivery_days: 5 },
        { provider: 'melhor_envio', carrier_name: 'Jadlog', service_code: 'me:3', service_name: '.Package', amount_cents: 2590, delivery_days: 2 },
      ],
      parcel_count: 1,
      quoted_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
  });

  app.post('/api/checkout', (request, response) => {
    if (request.get('authorization') !== 'Bearer e2e-id-token') {
      response.status(401).json({ error: 'Sessão de teste inválida.' });
      return;
    }
    if (!Array.isArray(request.body?.items) || request.body.items.length === 0) {
      response.status(400).json({ error: 'Carrinho vazio.' });
      return;
    }
    response.status(201).json({
      payment_method: 'hosted',
      order_id: 'GB-E2E-CHECKOUT',
      checkout_id: 'CHEC_E2E',
      init_point: 'https://pagamento.sandbox.pagbank.com.br/pagamento?code=e2e',
    });
  });

  const vite = await createViteServer({
    mode: 'e2e',
    appType: 'spa',
    server: { port: PORT, middlewareMode: true, hmr: false, ws: false,
      warmup: { clientFiles: ['./src/main.tsx', './src/e2e/E2EHarness.tsx'] } },
  });
  app.use(vite.middlewares);

  server.listen(PORT, HOST, () => {
    console.log(`E2E server listening on http://127.0.0.1:${PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await vite.close();
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

startE2EServer().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
