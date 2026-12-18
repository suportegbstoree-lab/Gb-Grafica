# GB Gráfica

Loja virtual em React/Vite com catálogo e administração no Firebase, autenticação Google, imagens de produtos hospedadas no Cloud Storage, upload privado de artes e Checkout PagBank hospedado. A API Express valida usuário, endereço, produtos, combinações, preços e notificações financeiras no servidor.

Funcionários, etiquetas de produção, rastreio e promoções relâmpago: consulte [configuração e uso](docs/staff-orders-promotions.md). As abas Identidade Visual e Fontes ficam separadas de Configurações. Para entrada de funcionários, sessão antiga e diagnóstico por e-mail, consulte [acesso ao painel](docs/staff-panel-access.md).

Promoções múltiplas, tema escuro, modelos PDF, fichas de pedido e operações nativas: consulte [Improvements — Part 2](docs/improvements-pt2.md).

PDFs internos da equipe, expediente, produção automática e upload de alfabetos: consulte [Improvements — Part 5](docs/staff-pdf-workflows.md).

## Rodar localmente

A loja usa o Melhor Envio para cotar as entregas. Veja [Frete pelo Melhor Envio](#frete-pelo-melhor-envio) para configurar e testar a conta.

Requisitos: Node.js 22, npm e Java 21 para os testes das regras Firebase.

```bash
npm ci
cp .env.example .env
npm run dev
```

Abra `http://localhost:3000`. Preencha o `.env` com credenciais de Sandbox; nunca versione esse arquivo.

Para usar um Quick Tunnel do Cloudflare, mantenha o site na porta 3000, execute o túnel em outro terminal e defina no `.env`:

```dotenv
APP_URL=https://seu-subdominio.trycloudflare.com
DEV_SERVER_ALLOW_NETWORK=true
VITE_ALLOWED_HOSTS=seu-subdominio.trycloudflare.com
```

Reinicie `npm run dev` depois de alterar variáveis de ambiente.

Use o nome exato do túnel que você controla; curingas como `.trycloudflare.com` são rejeitados. `APP_URL` define URLs da aplicação e não autoriza o acesso ao servidor de desenvolvimento por si só. O proxy precisa preservar o Host e o Origin públicos. Para acessar pela LAN, configure o IP exato em `VITE_ALLOWED_HOSTS` e execute `npm run dev -- --host 0.0.0.0` com a opção de rede habilitada.

`npm run dev` usa desenvolvimento explícito e escuta em `127.0.0.1`. `npm start` usa produção e exige `npm run build` antes; não inicia o Vite. Sem `NODE_ENV` ou `--mode`, a execução direta também usa produção. Valores inválidos ou conflitantes interrompem a inicialização.

O HMR usa a mesma porta HTTP. `DISABLE_HMR=true` também desliga o listener WebSocket. O servidor de testes E2E e o preview escutam em loopback por padrão; os endpoints simulados ficam restritos ao servidor E2E. Não publique o Vite/preview como servidor de produção. Consulte [Proteção do servidor local](docs/dev-server-security.md) para limites de arquivos e validação.

## Estrutura do repositório

Execute os comandos npm na raiz, onde ficam `package.json`, `package-lock.json`, `index.html`, `vite.config.ts` e `vercel.json`.

- `src/`: código da aplicação, incluindo `src/server/` e `src/e2e/E2EHarness.tsx`.
- `api/index.ts`: entrada da API para a Vercel; importa `src/server/app.ts`.
- `server.ts`: servidor local; usa a mesma aplicação Express.
- `public/`: arquivos estáticos.
- `scripts/`: utilitários de desenvolvimento, administração e validação.
- `e2e/` e `test/firebase-rules/`: testes de navegador e regras Firebase.

Na Vercel, use a raiz do repositório como **Root Directory** (campo vazio), `npm run build` como **Build Command** e `dist` como **Output Directory**, com Node.js 22. Antes de publicar a limpeza das cópias aninhadas, confira essa configuração: um projeto configurado para construir a partir de `src` precisa ser ajustado para a raiz.

`src/` não contém outro projeto npm. Não copie configurações, scripts ou a árvore completa do repositório para dentro dessa pasta. Relatórios locais de testes, inventários `tree*.txt`, pacotes e patches de manutenção são ignorados pelo Git. Credenciais e arquivos pessoais continuam locais.

## Verificações

Na primeira execução dos testes de navegador, instale o Chromium controlado pelo Playwright:

```bash
npx playwright install --with-deps chromium
```

```bash
npm test
npm run test:rules
npm run lint
npm run build
npm run test:smoke
npm run test:e2e
```

`npm run test:rules` requer Java 21 e inicia emuladores descartáveis do Firestore e do Storage com um projeto fictício `demo-*`. A suíte valida acesso público, propriedade dos dados, permissão administrativa, isolamento de pedidos, uploads privados e imagens públicas do catálogo sem acessar o Firebase real.

O smoke test inicia o bundle de produção em uma porta local e valida `/api/health`, a loja, as sete páginas comerciais, `robots.txt` e `sitemap.xml`. Os testes unitários simulam respostas do checkout sem chamar Firebase ou PagBank. Os testes E2E abrem a loja e o painel administrativo em desktop e mobile com dados isolados e APIs simuladas; não escrevem no Firebase nem criam checkout real no PagBank.

## SEO, acessibilidade e resiliência

- Metadados canônicos, Open Graph e Twitter são atualizados por rota.
- A loja publica dados estruturados `WebSite` e `Store`, além de `robots.txt` e `sitemap.xml`.
- A área administrativa e a página 404 recebem `noindex`.
- Há atalhos de teclado para o conteúdo, contenção de foco nos diálogos e controle de pausa do carrossel.
- A preferência de redução de movimento do sistema é respeitada.
- Imagens fora da primeira dobra usam carregamento tardio e decodificação assíncrona.
- Uma barreira global apresenta uma recuperação segura se a interface React falhar.
- O fallback visual usa a cópia pública íntegra do logo; o arquivo histórico `public/logo.png` está corrompido e não é mais usado em execução.

## Observabilidade e erros da API

- Toda resposta da API recebe o header `X-Request-Id`.
- Respostas de erro retornam `error`, `code` e `request_id` em JSON.
- O frontend apresenta a referência da requisição junto à mensagem, permitindo localizar a falha nos logs da Vercel.
- Os logs do servidor usam uma linha JSON por evento, com método, rota, status e duração.
- Corpos de requisição não são registrados; credenciais, CPF, telefone, e-mail e endereço são removidos de estruturas enviadas ao logger.
- CORS recusado, JSON inválido, payload excessivo, mídia incorreta e rota inexistente também seguem o mesmo contrato JSON.

Para operação normal, use `LOG_LEVEL=info`. Valores aceitos: `info`, `warn`, `error` e `silent`. `LOG_INCLUDE_STACK` deve permanecer `false`; ative temporariamente apenas durante uma investigação controlada.

## Variáveis na Vercel

Cadastre as variáveis em Project Settings → Environment Variables. Para produção, as principais são:

- `APP_URL=https://www.gblgrafica.com.br`
- `PAGBANK_ENV=production`
- `PAGBANK_TOKEN`
- `MELHOR_ENVIO_ENV`, `MELHOR_ENVIO_TOKEN`, `MELHOR_ENVIO_ORIGIN_CEP` e `MELHOR_ENVIO_CONTACT_EMAIL`
- `FIREBASE_SERVICE_ACCOUNT_JSON` ou as três credenciais Firebase separadas
- `FIREBASE_FIRESTORE_DATABASE_ID`
- `FIREBASE_STORAGE_BUCKET`
- `FIREBASE_APP_CHECK_MODE=monitor` durante a ativação inicial
- `FIREBASE_AI_MODEL` e `FIREBASE_AI_LOCATION` opcionais para a IA administrativa no servidor
- `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` para o App Check do cliente
- `LOG_LEVEL=info`
- `LOG_INCLUDE_STACK=false`

O token PagBank e a conta de serviço Firebase são exclusivos do servidor. A IA administrativa chama a Agent Platform Gemini API no backend com OAuth da conta de serviço existente. O navegador envia somente a ação e os textos para `/api/admin/ai/suggestions`, com login e App Check. Os quatro recursos do painel foram preservados. Confira a [ativação da IA administrativa](docs/ia-administrativa-seguranca.md) antes de publicar: são necessárias a API e a permissão IAM da conta de serviço, além do fechamento posterior do acesso direto antigo.

### NF-e de produtos no ADM

Em **Loja → Informações da Loja → Configuração de NF-e → Configurar NF-e**,
o administrador cadastra razão social, CNPJ, inscrição estadual, regime tributário (CRT)
e endereço fiscal do emitente. **Consultar CEP do emitente** preenche os dados
disponíveis, incluindo o código IBGE. A configuração e os padrões fiscais ficam
em `_fiscalSettings/nfe`, com leitura e escrita pela API exclusiva de administradores.
A UF fiscal do emitente orienta as sugestões para entregas dentro e fora do
estado a pessoas físicas sem inscrição estadual informada. Use os CFOP, CST/CSOSN
e natureza da operação confirmados pela contabilidade.

Em **Produtos → Catálogo**, **Só produtos com pendências fiscais** lista os
cadastros sem NCM, origem ou unidade comercial, com acesso direto à seção
de edição. Preencha o CEST quando aplicável. A classificação é opcional no
cadastro do catálogo. A conferência fiscal considera os itens de cada pedido.

Em **Pedidos → Pedidos do site**, abra **Ver pendências fiscais** para ver os
pedidos pagos disponíveis para conferência. O resumo usa a mesma validação do
rascunho e identifica os itens e campos pendentes. Em **Conferir NF-e**, revise
e clique em **Marcar como conferido** quando o emitente e os dados fiscais do
pedido estiverem completos. Alterações no cadastro do emitente pedem nova
conferência nos rascunhos, preservando seus dados salvos.

O código IBGE é obtido na consulta de CEP do checkout para novas entregas.
Para endereços fiscais antigos ou diferentes, use **Consultar CEP** no
rascunho e confira logradouro, número, bairro e complemento. Pedidos de
retirada, empresas e pacotes exigem revisão fiscal específica. Rascunhos com
pendências podem ser salvos. A edição exige um pedido pago sem estorno ou
cancelamento. Administradores podem delegar **Conferir e salvar rascunhos de
NF-e** junto com **Consultar pedidos e fichas de produção**.

O CPF e o rateio por item ficam em `orders/{id}/fiscal/checkout`. O comprador
pode salvar outro destinatário em **Minha conta → Dados da nota fiscal** e
alterá-lo no checkout. O perfil privado também pode guardar o CPF do pagador e
sugerir o endereço de entrega usando **Buscar CEP**. O destinatário escolhido
no checkout, inclusive CNPJ e inscrição estadual, fica no registro privado do pedido. Rascunhos e conferências
ficam em `orders/{id}/fiscal/draft`. O acesso fiscal passa pela API autenticada,
com App Check quando habilitado e respostas sem cache. Pedidos anteriores sem
CPF no registro fiscal exigem preenchimento autorizado. A configuração de
padrões é privada e alterações nela se aplicam como sugestões a novos
rascunhos, preservando o que já foi salvo.

#### Simulação no painel

```dotenv
# Variável exclusiva do servidor. Use disabled para manter a simulação desativada.
NFE_ENV=simulacao
```

O padrão é `disabled`. Abra **Pedidos → Simular NF-e** com um administrador
para conferir o pedido fictício e escolher o cenário: autorização, rejeição
ou timeout após aceitar o envio. **Consultar tentativa** recupera o resultado
pela mesma referência, mesmo depois de reabrir o painel. A autorização simulada
pode ser cancelada e os cenários podem ser reiniciados após o resultado.

A simulação usa apenas o exemplo incluso e grava a tentativa em
`_fiscalSimulations/{uid}`. Ela funciona independentemente do cadastro da loja,
do catálogo, do PagBank e do Melhor Envio. Os rascunhos seguem disponíveis em
qualquer ambiente. `homologacao` fica reservado para a integração fiscal real.

#### Integração fiscal e chave na etiqueta

Ao contratar a API, configure no servidor as credenciais do provedor e
confirme com a contabilidade o credenciamento, certificado ou outra forma de
assinatura aceita, série e numeração, regras por UF, tributos e discriminação
de pacotes. A integração real deverá validar autorização, consulta, rejeições,
cancelamento e XML/DANFE em homologação.

A preparação da etiqueta já lê o documento privado
`orders/{id}/fiscal/authorization`. Esse registro deverá ser escrito pelo
adaptador fiscal somente após confirmar a autorização para o pedido:

| Campo | Valor esperado |
| --- | --- |
| `orderId` | Identificador do próprio pedido |
| `source` | `provider` |
| `environment` | `production` |
| `status` | `authorized` ou `canceled`, conforme o provedor |
| `accessKey` | Chave de 44 dígitos usada pelo Melhor Envio |
| `reference` | Referência estável da autorização |
| `protocol` | Protocolo confirmado pelo provedor |

Quando uma nota autorizada estiver vinculada ao pedido, o Melhor Envio recebe
a chave pelo servidor. O documento de quem recebe a encomenda continua
sendo informado na preparação da etiqueta. A disponibilidade da nota é
revalidada na preparação, na compra e na geração da etiqueta. O preenchimento
manual continua disponível para pedidos sem uma autorização vinculada válida,
inclusive no fluxo de testes de envio já existente.

[Manuais do Portal Nacional da NF-e](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=ndIjl%2BiEFdE%3D)

### Frete pelo Melhor Envio

No painel da conta correspondente ao ambiente, acesse **Integrações → Permissões de Acesso → Gerar novo token** e habilite a cotação de fretes. Use este bloco no `.env` local e preencha os valores. Na Vercel, cadastre as variáveis no ambiente correspondente, com `MELHOR_ENVIO_ENV=production` e o token de produção antes de liberar pagamentos reais com entrega.

```dotenv
MELHOR_ENVIO_ENV=sandbox
MELHOR_ENVIO_TOKEN=
MELHOR_ENVIO_ORIGIN_CEP=
MELHOR_ENVIO_CONTACT_EMAIL=
# Opcional. IDs separados por vírgula. Em branco, usa os serviços retornados pela API.
MELHOR_ENVIO_SERVICES=
# Opcional. Use true para consultar automaticamente o rastreio das etiquetas emitidas.
MELHOR_ENVIO_TRACKING_ENABLED=false
# Ative apenas para continuar sincronizando pedidos antigos dos Correios.
CORREIOS_TRACKING_ENABLED=false
```

Cadastre o token como variável exclusiva do servidor, sem prefixo `VITE_`. Use o CEP real de postagem e o e-mail de suporte técnico exigido no `User-Agent`. Sandbox e produção usam tokens de contas separadas.

```bash
npm run shipping:check
npm run shipping:check -- --quote --destination 01001000 --weight 750 --length 25 --width 20 --height 15
```

O primeiro comando valida as variáveis locais. O segundo consulta o preço e o prazo de um volume na API. O checkout recalcula o frete com os volumes do catálogo e envia o valor fixo ao PagBank. A retirada na loja funciona independentemente da configuração de frete. Para expedir, use **Etiqueta de postagem** no pedido do ADM.

[Documentação da API do Melhor Envio](https://docs.melhorenvio.com.br/reference/introducao-api-melhor-envio)

### Etiqueta de postagem no ADM

Configure `MELHOR_ENVIO_SENDER` como JSON no servidor. Exemplo de formato:

```dotenv
MELHOR_ENVIO_SENDER='{"name":"GB Gráfica","email":"suporte@gblgrafica.com.br","phone":"16999999999","document":"CNPJ_DO_REMETENTE","state_register":"INSCRICAO_ESTADUAL","address":"Logradouro","number":"123","district":"Bairro","city":"Franca","state_abbr":"SP"}'
```

O CEP do remetente é `MELHOR_ENVIO_ORIGIN_CEP`. Se necessário, inclua
`complement` e `economic_activity_code` (CNAE). Para compras comerciais,
preencha o CNPJ e a inscrição estadual exigidos pelo Melhor Envio. Gere o token
com as permissões de cotação, carrinho, leitura de etiquetas, compra, geração e
impressão (`shipping-calculate`, `cart-read`, `cart-write`, `orders-read`,
`shipping-checkout`, `shipping-generate` e `shipping-print`). Para a prévia e o
cancelamento no ADM, inclua também `shipping-preview` e `shipping-cancel`.

Em **Etiquetas → Abrir etiqueta** ou **Pedidos → Etiqueta de postagem**, prepare o envio
com CPF/CNPJ do destinatário da entrega e ID da agência quando exigido. Se houver
uma NF-e autorizada de produção vinculada, o servidor usa a chave automaticamente.
Para os demais pedidos, informe a chave da NF-e no campo manual. Confira o custo e
confirme o débito na carteira do Melhor Envio. Depois que a compra for liberada,
emita e baixe o PDF. Se o arquivo estiver indisponível pela API, o ADM solicita
um link privado de impressão. Abra esse link com a conta que emitiu a etiqueta.
Se a API ainda estiver processando, consulte o andamento no painel. Para uma
preparação sem confirmação, consulte o carrinho do
Melhor Envio e vincule o ID do envio que tenha a identificação do pedido.
Use **Remover do carrinho** antes da compra para corrigir os dados e preparar
o envio novamente. Em **Consultar rastreio**, a confirmação de postagem pelo
Melhor Envio move o pedido para **A Caminho** e a confirmação de entrega move
para **Entregue**. O código pode aparecer após a postagem.

Após a compra, **Solicitar prévia do Melhor Envio** abre um link privado que
exige a sessão da conta emissora. Depois da emissão, **Ver e imprimir PDF**
abre o arquivo no ADM quando o provedor entrega o PDF. **Cancelar etiqueta**
solicita o cancelamento ao Melhor Envio antes da postagem. O status é confirmado
consultando a etiqueta na API. Eventual estorno da venda é tratado no PagBank.

Em **Cupons → Novo cupom → Aplicar em → Frete**, crie um desconto percentual
ou fixo sobre a entrega. Um cupom de 100% oferece frete grátis ao cliente. A loja
continua comprando a etiqueta com o saldo do Melhor Envio.

Em **Funcionários**, configure separadamente o acesso à consulta de etiquetas,
às operações de postagem e ao cadastro de cupons. Para cargos já salvos,
marque as novas permissões conforme a função de cada pessoa.

Para ativar a consulta automática, configure `MELHOR_ENVIO_TRACKING_ENABLED=true`
e `CRON_SECRET` para a rota `/api/internal/maintenance`. O agendamento consulta
até dez etiquetas por execução. Para etiquetas emitidas antes dessa configuração
estar disponível no código, faça a primeira consulta pelo ADM.

O checkout oferece serviços compatíveis com a emissão no painel. Para vários
volumes, ficam fora os que exigem etiquetas separadas por pacote, como Correios,
J&T, Loggi e Jadlog Centralizado. A Azul Cargo fica fora do checkout.

#### Testar o Melhor Envio com o PagBank em produção

Use `.env.sandbox.local` com `MELHOR_ENVIO_ENV=sandbox`, as credenciais da conta
de teste do Melhor Envio e um remetente de teste em `MELHOR_ENVIO_SENDER` com
CPF/CNPJ válido. `check` valida a configuração local. `prepare` cria um envio
fictício pela Jadlog com declaração de conteúdo. `buy` usa o saldo fictício da
conta de testes. Essas etapas dispensam pedidos da loja e chamadas ao PagBank.
Use o ID devolvido em `prepare` nas próximas etapas.

```bash
npm run shipping:label:sandbox -- check
npm run shipping:label:sandbox -- prepare
npm run shipping:label:sandbox -- status ID
npm run shipping:label:sandbox -- buy ID
npm run shipping:label:sandbox -- emit ID
npm run shipping:label:sandbox -- print ID
```

Aguarde a confirmação da compra antes de emitir. Se a compra ficar pendente,
consulte sua situação na conta de testes antes de tentar comprá-la novamente.
Aguarde a geração antes de imprimir. `print` salva o PDF quando a API entrega
o arquivo ou mostra o link privado para abrir com a sessão da conta sandbox.
Para testar a interface do ADM com
dados simulados, rode `npm run dev:e2e` e abra
`http://127.0.0.1:4173/__e2e/admin?shipping-label=1`.

A cobrança de pedidos reais com entrega exige o Melhor Envio em produção e o
remetente comercial configurado no ambiente de produção da Vercel. A compra da
etiqueta exige que o PagBank confirme a cobrança do pedido. Antes de habilitar
o frete real, valide as permissões, o saldo, o remetente e a emissão na conta
apropriada.
[Compra de etiquetas](https://docs.melhorenvio.com.br/reference/compra-de-fretes-1) ·
[Impressão em PDF](https://docs.melhorenvio.com.br/reference/impressao-de-etiquetas-em-arquivo)

### Limpeza dos pedidos de teste

Durante a limpeza, mantenha o checkout e as rotinas de envio da loja sem
atividade. Rode na raiz do projeto com as credenciais locais do Firebase Admin
apontando para o ambiente que você quer limpar.

```sh
npm run orders:reset
```

A prévia mostra o projeto, banco, bucket e as contagens. Se todo o histórico
desse destino for de teste, use o comando `--apply` exibido pela prévia.
Ele apaga todos os pedidos, inclusive fichas, subcoleções, artes, etiquetas,
rastreios, e-mails de pedido e avaliações vinculadas a compras. Também libera
as reservas de primeira compra e zera o contador de usos dos cupons cadastrados.
A rotina verifica o Firestore e as versões de artes acessíveis no Storage ao
terminar. A retenção do bucket continua aplicável a arquivos excluídos.

O procedimento preserva contas, produtos, cupons, moldes e campanhas. Para
cancelar um envio já comprado ou tratar um pagamento real, use o painel do
Melhor Envio ou do PagBank antes de limpar o histórico local.

### App Check

O frontend só inicializa o App Check quando `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` contém uma chave pública. A ausência da chave não impede login, desenvolvimento local ou build. O backend aceita três modos em `FIREBASE_APP_CHECK_MODE`:

- `off`: não verifica o header; padrão desativado para desenvolvimento antes da configuração;
- `monitor`: valida quando possível, registra ausências ou falhas e não bloqueia a requisição;
- `enforce`: rejeita rotas protegidas sem um token válido.

As rotas de frete, checkout, consulta de pagamento, atualização administrativa, acesso privado às artes e upload em partes (quando habilitado) usam a validação. `/api/health`, `/health` e o webhook PagBank permanecem fora do middleware porque são chamadas públicas ou servidor a servidor. O token é enviado no header `X-Firebase-AppCheck` apenas para a API da mesma origem, nunca em URL ou log. Redirecionamentos da API não são seguidos. Uma rejeição explícita do middleware por token ausente/inválido pode renovar o atestado e repetir a chamada uma única vez, antes de executar o handler; erros de login, rede e PagBank não acionam essa repetição.

O SDK renova os tokens automaticamente. A API confere também o App ID do cliente, usando por padrão `firebase-applet-config.json`; `FIREBASE_APP_CHECK_ALLOWED_APP_IDS` permite uma lista explícita de apps adicionais. `GET /api/app-check/status` aplica a mesma validação e retorna somente `mode` e `verified`. Quando há site key, o navegador consulta esse diagnóstico em segundo plano sem bloquear a montagem da loja. Firestore, Storage e Auth recebem os tokens pelo SDK Firebase. A IA recebe App Check na API própria, antes de verificar a autorização administrativa.

O helper da API espera até dez segundos para obter o atestado. Se o SDK não concluir essa etapa, a chamada segue sem token: em `monitor` pode continuar, enquanto em `enforce` é rejeitada pelo servidor. Não há liberação especial em `enforce`, nem repetição automática de uma aquisição que já falhou. O limite de espera do helper não modifica o ciclo interno dos demais SDKs Firebase.

A IA desta versão usa tokens de sessão App Check para a API própria e OAuth do servidor para o provedor; não usa Firebase AI Logic nem replay protection de tokens de uso limitado. A exigência do Firebase AI Logic de 2 de novembro de 2026 continua relevante para versões antigas que ainda chamam esse serviço diretamente. O [roteiro de migração](docs/ia-administrativa-seguranca.md) explica como fechar essa rota após validar a nova versão, mantendo a proteção dos demais serviços Firebase.

Para ativar em produção:

1. crie uma chave web baseada em pontuação do reCAPTCHA Enterprise para os domínios publicados;
2. registre a chave no Firebase App Check;
3. configure a site key pública na Vercel;
4. publique primeiro com `FIREBASE_APP_CHECK_MODE=monitor`;
5. confira os eventos `app_check_monitor_observation` nos logs;
6. altere para `enforce` somente quando o tráfego legítimo estiver enviando tokens.

Em desenvolvimento local, mantenha a site key vazia e o modo `off`, ou use `VITE_APP_CHECK_DEBUG=true` com `npm run dev` em localhost e cadastre o token gerado pelo SDK no console Firebase. Builds publicados rejeitam o modo de debug e também rejeitam `enforce` sem site key. Nunca coloque um token de depuração em variável `VITE_*`.

Veja o [roteiro completo de ativação e validação](docs/app-check-ativacao.md). `npm run security:app-check -- --production` verifica a configuração local correspondente ao build, sem conectar contas nem alterar o Firebase; a validação real depende do navegador e das métricas no console.

`PAGBANK_HOMOLOGATION_CAPTURE` deve permanecer ausente ou `false` em produção: essa variável ativa apenas a coleta Sandbox. A coleta para a validação final em produção exige a conta e a janela explícitas descritas abaixo.

## Campanhas por e-mail

Em **E-mails**, rascunhos podem ser enviados na hora ou agendados. Cancelar o
agendamento devolve a campanha para rascunho. Campanhas concluídas podem ser
editadas, excluídas ou reenviadas. O reenvio cria um novo registro com a versão
atual do conteúdo e confere as autorizações de recebimento novamente.

Em **Automações de marketing**, configure e ative os gatilhos para novo produto,
nova promoção ativa e novo cupom ativo. Eles ficam desativados inicialmente e se
aplicam aos novos cadastros. A campanha de uma promoção com início futuro entra
na fila a partir da vigência. Use `{{nome}}` no assunto ou no texto e
`{{codigo}}` para o código do cupom.

A fila só libera um agendamento a partir do horário escolhido no painel. O
`vercel.json` executa a fila diariamente. Para envio perto do horário escolhido,
configure a rotina de e-mail para executar a cada minuto no Vercel Pro ou use um
agendador externo que faça `GET /api/internal/email-dispatch` com
`Authorization: Bearer <CRON_SECRET>`. A fila usa o mesmo endpoint autenticado
que já existe na loja. [Limites do cron da Vercel](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)

## Firebase

- Adicione `localhost` e os domínios publicados em Authentication → Settings → Authorized domains.
- Ative o Cloud Storage no mesmo projeto do Firebase usado pela aplicação.
- Confirme que `FIREBASE_STORAGE_BUCKET` corresponde ao `storageBucket` de `firebase-applet-config.json`.
- Publique `firestore.rules` e `storage.rules` antes de liberar o checkout.
- A coleção `promocoes` precisa das regras desta versão para aparecer na loja.
- Configure uma política TTL para o campo `expiresAt` das coleções `_rateLimits`, `_checkoutRequests` e `_pagbankHomologation` para remover registros técnicos vencidos.

O `firebase.json` aponta explicitamente para o banco Firestore nomeado usado pelo projeto. Antes de publicar, selecione o projeto Firebase correto e confira o diff das regras:

```bash
npx firebase deploy --project gen-lang-client-0631415673 --only firestore:rules,storage
```

A geração do modelo composto lê imagens pelo navegador e a oficina envia os PDFs finais diretamente ao bucket. Aplique o CORS versionado em `firebase-storage-cors.json`:

```bash
gcloud storage buckets update \
  gs://gen-lang-client-0631415673.firebasestorage.app \
  --cors-file=firebase-storage-cors.json

gcloud storage buckets describe \
  gs://gen-lang-client-0631415673.firebasestorage.app \
  --format="default(cors_config)"
```

O CORS libera `GET` e `HEAD` para leitura web e `PUT` para os domínios do painel definidos no arquivo. Os PDFs da oficina são enviados por links assinados de escrita única. Inclua o domínio do ambiente de testes na regra de `PUT` se for diferente dos domínios listados.

O envio de bases PDF também usa um link assinado pela API, com tamanho exato, validade de cinco minutos e criação única do arquivo temporário. A API verifica a permissão de gerenciar bases, valida o PDF e publica a base após o envio. Se a conexão cair, o botão de enviar repete a mesma tentativa e aproveita o arquivo já armazenado. Uma falha de rede na resposta final preserva a base salva. Envios incompletos podem ser descartados na biblioteca.

Os testes E2E usam persistência e uploads simulados. Portanto, um teste E2E aprovado não confirma as permissões do projeto real. Se o painel funcionar em `/__e2e/admin`, mas o upload real devolver `storage/unauthorized` ou a gravação devolver `permission-denied`, publique os dois arquivos de regras com o comando acima, saia da conta administrativa e entre novamente para renovar o token com a claim.

### Administrador

O acesso administrativo aceita a custom claim `admin: true`. Depois que a conta Google já tiver feito ao menos um login, aplique a permissão usando as credenciais Firebase Admin do `.env`:

```bash
npm run admin:set -- --email administrador@exemplo.com
```

Depois disso, saia e entre novamente no site para receber um token atualizado. O documento `users/{uid}` com `role: admin` continua aceito para compatibilidade com a conta administrativa existente.

Para proteger a concessão de privilégios, as regras não permitem que clientes criem perfis com `role: admin` nem alterem o campo `role`, mesmo quando usam uma sessão administrativa. Use `npm run admin:set` para conceder o acesso pelo Firebase Admin. O perfil criado no primeiro login recebe `role: user`; uma claim administrativa válida continua permitindo o acesso ao painel.

As rotas autenticadas da API conferem a revogação do ID token e a situação da conta no Firebase Auth. Para uma claim `admin: true`, a API também consulta a claim atual antes de autorizar; o papel legado no documento do usuário continua sendo uma via administrativa independente. Essa verificação adicional requer acesso ao Firebase Auth e pode adicionar latência. Em caso de falha do serviço, a API rejeita temporariamente a operação com HTTP 503.

Para retirar o acesso de um administrador, remova **ambas** as permissões: a custom claim `admin` no Firebase Auth e o papel `admin` do documento `users/{uid}` no Firestore. Revogue também as sessões do usuário pelo Firebase Auth, conforme [a documentação do Firebase](https://firebase.google.com/docs/auth/admin/manage-sessions). Faça isso através de um procedimento administrativo autorizado e confira os dois registros; remover apenas uma das permissões não elimina a outra.

A verificação de revogação acima protege as rotas Express, mas não modifica a avaliação direta das regras do Firestore e Storage pelo cliente. Tokens já emitidos podem continuar contendo claims antigas até expirarem, e as regras atuais não consultam um registro de revogação. Para uma contenção imediata de acesso direto, use medidas apropriadas no Firebase e avalie controles adicionais de regras com testes isolados antes da implantação. A validação de tokens por si só não impede que alguém com uma URL assinada já emitida a use até seu vencimento.

### Artes personalizadas

- Formatos aceitos: PDF, PNG, JPG e WebP.
- Tamanho máximo: 15 MB.
- O navegador envia diretamente ao Cloud Storage usando `storage.rules`.
- O pedido guarda apenas o caminho privado do arquivo.
- Cliente e administrador recebem um link assinado de cinco minutos através da API.
- A arte deve ser anexada antes de o produto entrar no carrinho; não existe envio posterior pelo WhatsApp em novas compras.

#### Prevenção de abuso dos uploads

As regras limitam o tamanho de cada arquivo, mas não impõem cota agregada por usuário nem impedem uploads repetidos. Como o navegador envia as artes diretamente ao Storage, os rate limits da API Express não controlam esses envios. Não considere esse risco resolvido apenas pela autenticação ou pelo limite de 15 MB.

No console Firebase, acompanhe as métricas do App Check para Cloud Storage e considere a imposição apenas após verificar que os clientes legítimos enviam tokens válidos. A configuração de App Check da API Express e a imposição no Storage são independentes; App Check reduz abuso automatizado, mas não é uma cota de armazenamento.

Configure alertas de orçamento e monitore o uso do bucket. Alertas de orçamento não bloqueiam automaticamente uso nem cobrança. Antes de qualquer política de exclusão, inspecione os caminhos: artes pendentes usam `artworks/{uid}/pending/` e pedidos usam `artworks/{uid}/orders/`. Uma limpeza indiscriminada em `artworks/` pode apagar arquivos definitivos. Limitação agregada e limpeza segura requerem uma solução específica, testes e uma estratégia de implantação compatível com o fluxo atual.

Para dimensionar uma futura cota com dados do próprio bucket, o comando abaixo usa as credenciais Firebase Admin configuradas no ambiente e **apenas lista** objetos no prefixo `artworks/`. O relatório exibe totais e distribuição por conta, sem nomes de arquivos ou identificadores de clientes. Objetos de pedidos são examinados durante a listagem, mas não entram nos totais de pendentes. A listagem pode gerar operações cobradas pelo Storage.

```bash
npm run security:storage-report
# Opcional: ajustar o máximo de objetos examinados, entre 1 e 200000.
npm run security:storage-report -- --max-objects=100000
```

O limite padrão é 50000 objetos. Quando a listagem é interrompida pelo limite, o relatório é identificado como parcial e retorna código de saída 2; seus percentis não representam necessariamente o bucket inteiro. Tamanhos ausentes são informados separadamente. O conteúdo do bucket pode mudar durante a leitura, portanto os números descrevem a listagem observada, sem garantir um retrato transacional. O relatório considera objetos ativos e não inclui versões não atuais, objetos em exclusão reversível ou uploads ainda não concluídos.

### Personalização de texto

- O painel permite configurar produtos como `Texto`, `Upload de Arte`, `Texto + Imagem` ou sem personalização.
- As fontes disponíveis são administradas em Configurações. É possível cadastrar uma família CSS instalada no sistema ou enviar WOFF2, TTF ou OTF de até 3 MB pelo modal **Gerenciar fontes**; nenhuma opção comercial é fixada no código.
- O cliente informa o texto em um drawer, escolhe uma das fontes ativas e posiciona o conteúdo por clique, arraste ou teclado em uma prévia.
- Ao aplicar, o navegador produz uma imagem raster já composta com fundo, texto, fonte e posição e a envia para a área privada do Cloud Storage.
- Produtos `Texto + Imagem` aceitam JPG, PNG ou WebP como arte de origem. PDF permanece disponível apenas para produtos de upload sem texto, pois não pode ser composto no navegador.
- O pedido armazena o modelo pronto e também texto, fonte e posição como metadados de auditoria e compatibilidade.
- O servidor exige o arquivo composto, valida formato, assinatura, proprietário e metadado técnico e o move para o caminho definitivo do pedido.
- Cliente e administrador acessam o modelo por URL assinada de cinco minutos. No painel, a produção abre a imagem pronta; quando existir arte original, ela permanece disponível separadamente.
- No checkout, a assinatura do arquivo e sua cópia para o pedido usam a mesma geração do objeto no Storage. Se o arquivo validado for substituído e aquela geração deixar de existir, o checkout pede um novo envio. A limpeza do arquivo temporário só o remove se a geração atual ainda for a validada.
- A cópia definitiva fornece somente metadados necessários e não transfere intencionalmente o metadado de token de download da origem. O comportamento de acesso e eventuais URLs de longa duração devem ser conferidos em um projeto Firebase descartável; arquivos já existentes não são modificados por essa alteração.

### Imagens do catálogo

- O cadastro de produtos aceita JPG, PNG e WebP enviados pelo computador, com até 8 MB por arquivo.
- A imagem principal e várias imagens de galeria são hospedadas em `catalog/products/{productId}`.
- A leitura individual é pública porque essas imagens aparecem na vitrine; gravação, listagem e exclusão exigem a custom claim `admin: true`.
- Arquivos recebem nome aleatório, extensão coerente com o MIME e não podem ser sobrescritos.
- Uploads feitos durante uma edição são removidos se o administrador descartar o formulário; imagens substituídas também são limpas depois do salvamento.
- URLs externas existentes continuam aceitas para manter compatibilidade com o catálogo antigo.

### Categorias, identidade e promoções

- Ícones de categoria, logo, banner principal e banners de promoção aceitam JPG, PNG e WebP de até 8 MB.
- Categorias podem ser renomeadas e ordenadas no painel; a loja usa o campo `ordem` e mantém itens antigos sem esse campo ao final da lista.
- Promoções exigem um produto ou categoria como alvo e desconto percentual ou fixo. Se houver mais de uma promoção aplicável, somente o menor preço é usado; descontos não são acumulados.
- O navegador exibe a promoção, mas o preço final é recalculado no servidor antes de criar o pedido e o Checkout PagBank.
- Arquivos públicos administrativos ficam em `catalog/categories`, `catalog/site`, `catalog/promotions` e `catalog/fonts`; somente administrador pode criar, listar ou excluir.

## Integridade do checkout

- Cada tentativa recebe um UUID e uma reserva persistente em `_checkoutRequests`.
- A mesma chave é enviada ao PagBank no header `x-idempotency-key`.
- O webhook é deduplicado pelo hash do corpo recebido.
- Atualizações financeiras usam transação Firestore.
- Pagamentos `PAID` só são aplicados quando valor, moeda e identificadores correspondem ao pedido. Cartão e Pix exigem o valor exato; no boleto do Checkout Hospedado também é reconhecido exclusivamente o acréscimo de R$ 1,00 devolvido pelo PagBank ao comprador.
- Uma confirmação de pagamento exige uma cobrança identificada e o status `PAID` na própria cobrança. Um status de checkout sem cobrança, ou o estado do documento pai de uma cobrança sem status, não confirma o pedido.
- Webhooks com assinatura válida seguem a verificação oficial `SHA-256(token-payload)` sobre o corpo bruto.
- Se o Sandbox omitir ou enviar uma assinatura divergente, o payload é descartado como fonte de verdade e serve apenas para acionar uma consulta autenticada ao PagBank. Somente o evento devolvido pela API pode alterar o pedido.
- A consulta alternativa possui limites locais e persistentes e exige coincidência dos identificadores e dados financeiros antes de registrar a notificação como evidência.
- No retorno do Checkout, uma rota autenticada consulta o checkout e as cobranças diretamente no PagBank como mecanismo de reconciliação.
- A reconciliação usa somente identificadores já vinculados ao pedido e constrói os endpoints no servidor, sem seguir URLs recebidas do navegador ou do payload.
- Eventos reconciliados também são deduplicados e passam pelas mesmas validações de valor, moeda, método e transição de estado aplicadas ao webhook.
- Pagamento e andamento operacional são armazenados separadamente.
- Estornos confirmados são registrados em centavos (`pagbankRefundedAmountCents`). Um estorno parcial coloca o pagamento em análise; um estorno total o cancela. O andamento de produção já registrado é preservado para auditoria, e a API impede novos avanços enquanto o pagamento não estiver íntegro.
- A confirmação de pedidos pagos é novamente consultada no PagBank antes de avançar sua etapa operacional. Se a cobrança não puder ser identificada ou o PagBank estiver indisponível, a mudança é adiada; pedidos legados sem identificação suficiente precisam de conciliação manual. Notificações antigas não reduzem o valor estornado já registrado.
- Essa verificação ocorre nas notificações e nas consultas ou mudanças operacionais; não há varredura periódica automática de todos os pedidos. Um estorno parcial é apresentado pelo estado existente “Pagamento em análise”, sem uma nova tela de reembolso.

Configuração de produção, endpoint próprio, diferença entre chave de cartão e de webhook e diagnóstico sem cobrança: consulte [PagBank — configuração](docs/pagbank-production-setup.md).

## Evidências para homologação PagBank

O modo de homologação registra a comunicação real do servidor com o Checkout PagBank e os webhooks validados por assinatura ou por consulta autenticada à API PagBank. Ele não registra o token do PagBank nem a assinatura do webhook e só funciona em Sandbox.

Use um ambiente local ou Preview isolado com:

```dotenv
PAGBANK_ENV=sandbox
PAGBANK_TOKEN=seu_token_sandbox
PAGBANK_HOMOLOGATION_CAPTURE=true
```

Não use dados pessoais ou cartões reais. Crie um checkout novo para cada meio que será demonstrado — cartão, Pix e boleto — e conclua o fluxo no Checkout Sandbox. Depois de receber os webhooks, exporte os três pedidos em um único anexo:

```bash
npm run pagbank:homologation:export -- \
  --order GB-PEDIDO-CARTAO \
  --order GB-PEDIDO-PIX \
  --order GB-PEDIDO-BOLETO
```

Também é possível definir o nome do arquivo:

```bash
npm run pagbank:homologation:export -- \
  --orders GB-PEDIDO-CARTAO,GB-PEDIDO-PIX,GB-PEDIDO-BOLETO \
  --output anexo-homologacao-pagbank.txt
```

O exportador lê a coleção técnica `_pagbankHomologation` usando Firebase Admin e produz um `.txt` com:

- endpoint, método e headers seguros do request;
- body exato enviado a `/checkouts`;
- status e body exatos retornados pelo PagBank;
- requests reais dos webhooks e o método usado para verificá-los;
- responses reais devolvidos pela aplicação.

O arquivo exportado é ignorado pelo Git. Revise-o antes do envio e confirme que os três meios aparecem. Ao terminar, volte `PAGBANK_HOMOLOGATION_CAPTURE` para `false` e remova a variável do ambiente de homologação.

## Evidências da validação final em produção

A coleta fica desligada por padrão. Ela captura somente checkouts da conta Firebase indicada no servidor, dentro de uma janela UTC de no máximo duas horas. Não existe parâmetro no navegador para ligar a coleta. Webhooks precisam ter passado pela validação existente e corresponder a um checkout capturado para a mesma conta e janela.

Notificações recebidas depois da janela continuam seguindo o processamento normal de pagamentos, mas não entram no anexo. Planeje a janela para incluir a confirmação do método testado.

Os registros continuam na coleção técnica `_pagbankHomologation`, bloqueada para os clientes pelas regras existentes. Em produção, somente campos técnicos permitidos são preservados nos corpos: identificadores, estados, meios, valores, datas e callbacks conhecidos. Cliente, endereço, cartão, textos livres, links de pagamento e campos desconhecidos são mascarados antes da gravação. O anexo declara que os corpos estão sanitizados; não apresenta dados omitidos como se fossem uma reprodução integral.

### Ativar somente quando o teste estiver pronto

1. Aplique o patch, valide e confira que o projeto Vercel constrói a partir da raiz do repositório.
2. Identifique no Firebase Authentication o UID da conta que fará a compra de teste.
3. Gere o início e o fim da janela imediatamente antes da configuração/deploy:

```bash
node -e 'const start = new Date(); const end = new Date(start.getTime() + 2 * 60 * 60 * 1000); console.log("PAGBANK_PRODUCTION_CAPTURE_START_AT=" + start.toISOString()); console.log("PAGBANK_PRODUCTION_CAPTURE_END_AT=" + end.toISOString());'
```

4. Na Vercel, configure em conjunto o ambiente, o token de produção como Secret e a captura:

```dotenv
PAGBANK_ENV=production
PAGBANK_TOKEN=<token de produção; somente no servidor>
PAGBANK_HOMOLOGATION_CAPTURE=false
PAGBANK_PRODUCTION_CAPTURE_USER_ID=<UID da conta de teste>
PAGBANK_PRODUCTION_CAPTURE_START_AT=<início UTC gerado acima>
PAGBANK_PRODUCTION_CAPTURE_END_AT=<fim UTC gerado acima>
```

Mantenha `APP_URL` e as origens públicas corretas. A coleta não exige alterar o modo atual do App Check. Publique um novo deployment para carregar os valores. O tempo do build faz parte da janela: confira o horário antes da compra.

5. Crie um checkout novo pela conta indicada, faça o teste acordado com o PagBank e anote o ID `GB-...`. Confira os eventos `pagbank_homologation_checkout_captured` e `pagbank_homologation_webhook_captured` nos logs. Falhas de captura são registradas em `pagbank_homologation_capture_failed`; a captura não muda o resultado do pagamento.
6. Exporte localmente usando Firebase Admin no mesmo projeto/banco. O exportador não usa o token PagBank e não precisa trocar seu `.env` local de Sandbox para produção. Informe a URL pública nesse comando para preservar os callbacks conhecidos ao sanitizar novamente o anexo:

```bash
APP_URL=https://www.gblgrafica.com.br npm run pagbank:homologation:export -- --environment production --order GB-IDDOSEUPEDIDO
```

O arquivo é criado sem sobrescrever outro, com permissão local `0600`, e contém o ambiente no nome. A exportação recusa registros de outro ambiente. Se não houver webhook validado capturado, o anexo informa sua ausência; não fabrica confirmação. Revise o anexo antes de enviar ao suporte.

7. Após obter o anexo, remova as três variáveis `PAGBANK_PRODUCTION_CAPTURE_*` e publique um novo deployment. A coleta já para automaticamente ao final da janela, mesmo sem esse novo deploy. O campo `expiresAt` continua com retenção de 14 dias; a exclusão dos registros depende da política TTL configurada no Firestore.

Esta etapa prepara a evidência do teste; não gera a chave pública solicitada pelo suporte nem altera o contrato do Checkout Hospedado.

## Documentos comerciais

O rodapé contém páginas públicas de identificação da loja, privacidade, termos, trocas e reembolsos, prazos de produção, artes personalizadas e LGPD. Antes de liberar vendas, preencha em **Admin → Configurações**:

- razão social ou nome completo do fornecedor;
- CNPJ ou CPF;
- endereço físico/comercial;
- e-mail de atendimento;
- e-mail de privacidade/LGPD;
- prazo padrão de produção.

Enquanto algum desses dados estiver ausente, as páginas exibem um aviso de documento em preparação. O checkout exige aceite explícito e o servidor registra a data e as versões aceitas no pedido. Os textos são uma base operacional e devem ser conferidos com os dados reais da empresa e, idealmente, revisados por profissional jurídico antes da publicação comercial.

## Publicação

Após validar Sandbox e configurar as variáveis de produção:

```bash
git add -A
git status
git commit -m "fix: harden store flows and interactions"
git push origin main
```

Com o repositório conectado à Vercel, o push inicia um novo deploy. Confira `/api/health`, login, frete, criação do checkout e recebimento do webhook antes de divulgar a loja.

## Administrative access revocation

Administrative access now requires a server-owned authorization record in addition to the existing role/claim. Prepare and migrate current administrators **before deploying** the new rules or application; see [Admin access revocation](docs/admin-revocation.md) for the required `(default)` registry, IAM connection and rollout order.

```bash
npm run admin:sync -- --dry-run
npm run admin:sync -- --apply
npm run admin:set -- --email admin@example.com --revoke
```

The grant command retains its original syntax. Run revocation through this command rather than changing only a claim or profile manually.

Para revogar o acesso de funcionários de qualquer cargo, inclusive cargos personalizados, use apenas o e-mail cadastrado:

```bash
npm run staff:set -- --email funcionario@exemplo.com --revoke
```

Não é preciso informar o cargo. O comando aplica a mesma revogação usada no painel: bloqueia os registros no banco principal e no `(default)`, remove as claims de acesso ao painel e revoga as sessões. Preserva a conta de cliente, os pedidos e as permissões dos demais funcionários. Para conferir o destino sem alterar o acesso, acrescente `--dry-run`. Contas administrativas continuam usando `npm run admin:set -- --email administrador@exemplo.com --revoke`. O comando de funcionários exige `--revoke`; a atribuição de cargos permanece em **Equipe → Funcionários**. Usa as mesmas credenciais Firebase Admin já configuradas no `.env`.

Em **Equipe → Funcionários**, atribuir **Administrador** cria acesso administrativo completo cujo cargo outro administrador pode alterar. O nome e as permissões são os mesmos. Administradores já existentes continuam protegidos, inclusive registros antigos sem o campo de proteção. Para criar a modalidade alterável pelo terminal, use `npm run admin:set -- --email administrador@exemplo.com --editable`; o comando sem `--editable` continua concedendo acesso protegido. Veja [administradores e proteção de cargos](docs/administradores-alteraveis.md) para implantação e verificações.

## Modelos de cadernos

O editor de personalização abre em modal, com texto em várias linhas, tamanho, cor e prévia ao vivo. Veja [o guia do editor](docs/personalization-editor.md). A personalização oferece contracapa automática ou enviada pelo cliente, visualizador interno com zoom e download em JPG/PDF na resolução original. Veja [aplicação e funcionamento](docs/notebook-personalization.md). A migração da IA administrativa para OpenAI está registrada em [TODO.md](TODO.md).

Veja [configurações e acesso temporário](docs/store-settings.md).

Os cards se adaptam à largura disponível, o seletor da contracapa usa o botão do site e adicionar produtos mantém a loja aberta com confirmação visual. Veja [o guia dos ajustes de catálogo e carrinho](docs/cart-layout.md).

O editor oferece [controle independente das linhas](docs/text-lines.md), com fonte e cor compartilháveis. Os botões de exportação JPG/PDF aparecem somente em **Admin → Pedidos**; as prévias do cliente continuam disponíveis.

O [formato de impressão e a ficha de produção](docs/print-production.md) permitem cadastrar medidas e sangria por produto, conferir a qualidade e registrar a aprovação da arte. O PDF administrativo usa as medidas salvas no pedido; produtos antigos continuam compatíveis.

### Oficina de PDFs da equipe

Biblioteca interna, moldes compatíveis com o programa Python, edição por linhas, fila em lote e XLSX para CSV. A conversão mantém todas as linhas; somente etiquetas sem rastreio correspondente na planilha ficam em Pedidos manuais, independentemente da identificação de base. Veja a [correção de planilhas e etiquetas](docs/correcao-planilhas-e-etiquetas.md). Consulte [o guia de ativação e uso](docs/staff-pdf-workshop.md). As permissões `documents.generate` e `documents.templates.manage` são independentes.

A organização das telas, os destaques de classificação e as ajudas opcionais do painel estão descritos em [Legibilidade do admin](docs/admin-legibilidade.md).

O Agente GB oferece [impressão de PDFs locais](docs/impressao-local-termica.md) pelo ícone da bandeja do Windows: arquivos multipágina, quantidade de cópias confirmada uma vez e fluxo separado do checkout.

O [editor de moldes responsivo](docs/moldes-responsivos-e-importacao.md) mantém a prévia ajustada à janela e permite associar a base recém-enviada sem perder o rascunho. Criar molde fica no topo da biblioteca, e a categoria usa seleção explícita.

### Limpeza das etiquetas importadas de teste

Com as credenciais locais do Firebase Admin, rode na raiz do projeto:

```sh
npm run labels:reset
```

Esse comando só mostra a prévia. Para aplicar a limpeza, copie o comando com
`--apply=PROJETO/BANCO/BUCKET` exibido ao final. O destino precisa coincidir
exatamente com o Firebase configurado, como em `orders:reset`.

A limpeza remove todas as importações de etiquetas (inclusive abertas e
protegidas), páginas individuais, partes temporárias, PDFs completos/excluídos,
versões antigas e arquivos órfãos sob `staff-label-imports/`. Também remove o
índice de rastreios das etiquetas e o histórico de importações removidas.
Categorias, vínculos SKU/produto → categoria/base, bases, moldes e a política de
retenção ficam preservados. Os pedidos do site, histórico de produção, designs
manuais feitos, embalados, lotes e estações de impressão também permanecem.

Durante a aplicação, mantenha importações e impressão sem atividade. A rotina
confere o Firestore e o Storage ao terminar e pode ser repetida após uma falha
para remover o que restou. Apaga somente as gerações de objetos que listou; novas
versões simultâneas fazem a verificação final falhar em vez de serem apagadas sem
constar no plano. Políticas de retenção/soft delete do bucket continuam valendo.
Rastreios reimportados conservam os estados anteriores de Feitos/embalagem.
Os rascunhos e filas locais dos navegadores não são apagados por esse comando.
