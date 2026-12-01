# Agente GB — checkout de pedidos

Windows 10/11, impressora térmica instalada com driver Windows (USB ou rede).

## Instalar ou atualizar

1. No site, entre em Gerar PDF > Checkout de pedidos > Configurar checkout e estações e baixe o agente atual.
2. Extraia o ZIP. Se já usa o agente, resolva as impressões pendentes no site, aguarde o recibo e feche a janela do agente antes de executar `Instalar.cmd`.
3. O instalador baixa Node 22 oficial e verifica seu SHA-256. A impressão térmica usa **GNU AGPL Ghostscript x64, versão 10.08 ou superior**. Se não estiver instalado, o instalador baixa automaticamente o executável oficial 10.08 x64 (cerca de 62 MB), confere o SHA-256 publicado e abre a instalação oficial. Basta concluir essa janela; não precisa procurar no WinGet ou baixar por outro computador. A licença e a confirmação do instalador oficial continuam visíveis. O ZIP não redistribui binários de terceiros.
4. Uma instalação existente preserva `config.json` e `journal.json`, sem pedir novo pareamento. Na primeira instalação, gere uma estação no site e informe a URL HTTPS da loja e o código de uso único (10 minutos). Não é necessário certificado QZ nem chave do Firebase.
5. Ao terminar, o instalador abre o agente. Nas próximas vezes, use o atalho `Iniciar Agente GB`. O console deve indicar **Agente GB 2026.12.01.3** e **Termica P&B de 1 bit + spooler Windows**. Mantenha a janela aberta/minimizada; iniciar com o Windows é opcional.
6. Nas preferências da impressora Windows, configure o tamanho real da etiqueta (ex.: 100 × 150 mm), orientação e resolução da térmica. O agente lê o tamanho do papel desse driver antes da impressão e usa sua resolução nativa. No site, selecione estação/impressora e confira uma impressão de teste antes de usar o lote inteiro.

## Conferir, imprimir e embalar

O leitor funciona como teclado e envia Enter após o rastreio. A conferência abre em uma janela flutuante no site, com ações fixas no rodapé. É possível minimizar e retomar sem cancelar nem perder os itens conferidos.

Cada unidade requer confirmação, tanto para planilha quanto para etiqueta avulsa. Só o último clique envia a etiqueta, ou o botão Imprimir quando há mais de uma etiqueta para o mesmo rastreio. Bipes repetidos não conferem itens. O pedido entra em Embalados após o agente informar o envio ao sistema de impressão do Windows; não vira Enviado. O histórico de Embalados e a reimpressão ficam no próprio checkout.

## Se não imprimir

Confira a versão e o modo exibidos no terminal. Se não aparecer `2026.12.01.3`, feche o agente antigo e instale o ZIP atualizado. Instalar apenas Ghostscript não atualiza o agente.

Durante uma tarefa, o terminal mostra Tarefa recebida, impressora selecionada, papel/DPI, PDF validado e Spooler Windows confirmou tarefa [ID]. Se continuar apenas em Aguardando tarefa, confira no site a estação/impressora escolhidas e o estado da conferência. A confirmação agora exige StartDoc/EndDoc e um ID real da fila correspondente à impressora e à tarefa. O Windows ainda pode não detectar um defeito físico ou a ausência de papel; confira a fila e o equipamento se o ID for confirmado sem sair papel.

O terminal agora informa a etapa e os detalhes da falha: `Preparacao` (impressora, papel ou arquivo antes de chamar o Windows) ou `Envio ao Windows` (falha/timeout do renderizador, com saída física incerta). Copie esse texto para diagnóstico. Não envie `config.json`, token da estação ou a pasta de instalação.

Falhas e impressões incertas continuam exigindo a resolução apropriada no site; o diagnóstico não dispara outra cópia automaticamente. A instalação/download automática da dependência não substitui a investigação de erro do driver ou da impressão física.

## Qualidade térmica e pontinhos

A saída padrão é **monocromática de 1 bit**, sem suavização de texto ou gráficos. O Ghostscript renderiza um BMP no papel e DPI reais do driver, sem abrir uma impressora. Depois o agente envia o bitmap por GDI diretamente ao spooler Windows, com uma cópia e simplex. Uma função de limiar por página converte tons claros em branco e escuros em preto antes do raster ser enviado ao Windows. Isso evita que pixels cinza de fundo/bordas sejam transformados pelo driver em retícula de pontos. O PDF individual salvo no Firebase permanece original; o tratamento ocorre somente na saída local de impressão.

O agente confirma tamanho, geração e SHA-256 do PDF recebido antes de imprimir. Etiqueta renderizada em branco, com múltiplas páginas, bitmap inválido ou dimensões divergentes é recusada antes de criar trabalho de impressão. A cópia é única e simplex. Se o tamanho do papel não puder ser lido, falha antes de enviar ao Windows; não presume A4. Não muda firmware, densidade, velocidade, resolução ou preferências permanentes da impressora.

Se a saída física ainda tiver pontilhado, confira também o driver ZDesigner: em Preferências de impressão > Dithering, a Zebra recomenda Smooth = None para problemas de granulação. Os nomes variam entre versões do driver. Não ative modo Foto/escala de cinza para etiquetas de códigos. Confirme a leitura dos códigos no leitor real e se o tamanho do papel corresponde à etiqueta.

Referências: https://ghostscript.readthedocs.io/en/latest/Devices.html#ms-windows-printers e https://support.zebra.com/article/000031487.

## Senha e permissões

Configure a senha no site. Além da senha, o funcionário precisa da permissão de pular conferência. A liberação dura 15 minutos, vale para o usuário/estação e é revogada quando a senha muda. A revisão de quantidade ilegível permanece obrigatória. A senha não é salva no navegador. Dê a permissão de configurar checkout apenas aos responsáveis.

## Impressão pendente

Uma desconexão depois de imprimir não provoca outra cópia: o agente mantém um recibo local e repete só a confirmação. Se ele fechar durante a chamada da impressora, o site exige que um responsável confira fisicamente e registre se a etiqueta foi impressa. Falha anterior à impressão permite tentativa explícita. Reimpressões exigem confirmação e preservam a contagem de embalados.

O retorno isolado do renderizador não confirma o envio. O agente exige um bitmap válido e não vazio, criação da tarefa via StartDoc, cópia das linhas do bitmap, finalização EndPage/EndDoc e recibo com ID do spooler. Estado conhecido de pausa/erro/sem papel/offline na fila impede aceite automático. Drivers térmicos genéricos não garantem a detecção de falta de papel, atolamento ou saída física. Não use impressoras virtuais que abram uma janela para salvar arquivo. Não há troca automática para outro renderizador nem reenvio em caso de impressão incerta.

## Manutenção

O agente usa somente HTTPS de saída (porta 443), sem abrir servidor/porta local. Não mexe na geração de PDFs consolidados. Para desautorizar, revogue a estação no site. Para trocar de loja/conta Windows, faça novo pareamento.

Os dados locais ficam em `%LOCALAPPDATA%\GBGrafica\PrintAgent`: token restrito à estação, diário de impressão e PDF temporário apagado após confirmação. Não compartilhe essa pasta. O token não acessa catálogo, clientes nem outras estações. Não apague o diário durante uma impressão pendente. Para desinstalar, feche o agente, revogue a estação e remova o atalho da pasta Inicializar e a pasta PrintAgent.

Compatibilidade técnica: é possível escolher explicitamente `"printEngine":"sumatra"` no config.json, com SumatraPDF instalado. Esse modo solicita monochrome, uma cópia e simplex, mas não possui o recibo nativo do modo thermal: exige conferência física e resolução pelo responsável, sem embalamento automático. Só altere com o agente fechado e sem impressão pendente. `"printEngine":"thermal"` é o padrão, inclusive em configurações antigas sem essa propriedade. Um caminho personalizado de Ghostscript pode ser definido em `"ghostscript"`.

Ghostscript e SumatraPDF são programas externos. O instalador do agente baixa e abre a instalação oficial do Ghostscript quando necessário; o SumatraPDF é opcional e instalado separadamente. A execução usa argumentos literais, sem shell; tamanho/nome da impressora nunca são inseridos em código PostScript. O modo de compatibilidade não é usado automaticamente em falhas.

Download oficial fixado: https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/tag/gs10080. SHA-256 do instalador x64: `52a91b8bf09298788d7a57b9206127026c23eacd75405f0a131e26dc381dce50`. A Artifex desabilitou a instalação silenciosa: https://artifex.com/blog/ghostscript-10.01.0-disabling-silent-install-option.

O pacote inclui `windows-spool.ps1`, código público que usa o PowerShell/.NET já presentes no Windows. Não requer .NET SDK no computador do cliente. Copie/instale todos os cinco arquivos do ZIP pela execução de Instalar.cmd.
