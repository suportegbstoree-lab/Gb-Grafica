# Agente GB — checkout de pedidos

Windows 10/11, impressora térmica instalada com driver Windows (USB ou rede).

1. No site, entre em Gerar PDF > Checkout de pedidos > Configurar checkout e estações.
2. Gere uma estação e baixe/extraia este ZIP. Execute `Instalar.cmd` como o usuário que usará a impressora. Informe a URL HTTPS da loja e o código de uso único (10 minutos).
3. O instalador baixa Node 22 oficial, verifica SHA-256 e instala SumatraPDF via WinGet se necessário. Se o Windows não tiver WinGet, instale SumatraPDF pelo site oficial e repita. Não é necessário certificado QZ, permissão de administrador do site no computador ou chave do Firebase.
4. Abra o atalho `Iniciar Agente GB` e mantenha-o aberto/minimizado. A inicialização com o Windows é opcional.
5. Configure no driver o tamanho real da etiqueta (ex.: 100 × 150 mm). No site, selecione estação e impressora. Faça primeiro uma conferência e impressão de teste.

O leitor funciona como teclado e envia Enter após o rastreio. Cada unidade do XLSX/CSV requer uma confirmação. Só o último clique envia a etiqueta, ou o botão Imprimir quando houver mais de uma etiqueta para o mesmo rastreio. Bipes repetidos não conferem itens. O pedido só entra no contador Embalados após o agente informar o envio ao sistema de impressão do Windows; não vira Enviado.

## Senha e permissões

Configure a senha no site. Além da senha, o funcionário precisa da permissão de pular conferência. A liberação dura 15 minutos, vale para o usuário/estação e é revogada quando a senha muda. Nenhuma senha é salva no navegador. Dê a permissão de configurar checkout apenas aos responsáveis.

## Impressão pendente

Uma desconexão depois de imprimir não provoca outra cópia: o agente mantém um recibo local e repete só a confirmação. Se ele fechar durante a chamada da impressora, o site exige que um responsável confira fisicamente e registre se a etiqueta foi impressa. Falha anterior à impressão permite tentativa explícita. Reimpressões exigem confirmação e preservam a contagem de embalados.

O retorno do SumatraPDF confirma o envio ao sistema de impressão. Drivers térmicos genéricos não garantem a detecção de falta de papel, atolamento ou saída física. Faça a validação na impressora real antes de uso em produção. Não use impressoras virtuais que abram uma janela para salvar arquivo. O PDF é impresso em uma cópia, com ajuste à área do papel configurado.

## Manutenção

O agente usa somente HTTPS de saída (porta 443), sem abrir servidor/porta local. Não mexe na geração de PDFs consolidados. Para desautorizar, revogue a estação no site. Para trocar de loja/conta Windows, faça novo pareamento.

Os dados locais ficam em `%LOCALAPPDATA%\GBGrafica\PrintAgent`: token restrito à estação, diário de impressão e PDF temporário apagado após confirmação. Não compartilhe essa pasta. O token não acessa catálogo, clientes nem outras estações. Não apague o diário durante uma impressão pendente. Para desinstalar, feche o agente, revogue a estação e remova o atalho da pasta Inicializar e a pasta PrintAgent.

Código do agente: `agent.mjs`. SumatraPDF é instalado separadamente, não é redistribuído neste pacote. Documentação da impressão: https://www.sumatrapdfreader.org/docs/Command-line-arguments
