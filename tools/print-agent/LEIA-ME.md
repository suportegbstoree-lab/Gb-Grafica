# Agente GB — checkout de pedidos

Windows 10/11 de 64 bits, impressora instalada pelo driver Windows (USB ou rede).

## Instalar ou atualizar

1. Publique a atualização do site. Em Gerar PDF > Checkout de pedidos > Configurar checkout e estações, baixe o agente atual.
2. Extraia o ZIP completo e feche o agente antigo. Execute **Instalar.cmd**. Não apague config.json nem journal.json. Uma pendência não impede a atualização com o agente fechado: o diário é preservado e nenhuma impressão antiga é repetida automaticamente.
3. O instalador baixa Node 22 e SumatraPDF portátil oficial 3.6.1 x64, verificando SHA-256. Ghostscript x64 10.08 ou superior somente prepara o arquivo preto e branco. Se necessário, o instalador baixa/verifica o instalador oficial e abre sua janela; conclua a instalação. O ZIP do agente não contém executáveis de terceiros.
4. Pareamento existente é preservado. Na primeira instalação, gere uma estação no site e informe o código de uso único (10 minutos). Não precisa chave Firebase nem certificado QZ.
5. O instalador abre o diagnóstico. Confirme **Agente GB 2026.12.27.1** e **SumatraPDF + limpeza P&B** no registro. O atalho Iniciar Agente GB serve para as próximas vezes. Minimizar ou fechar o diagnóstico mantém o agente na bandeja do Windows.
6. No driver Windows, configure o tamanho real da etiqueta e a orientação. No site, escolha a estação e a impressora corretas, por exemplo ZDesigner ZD220-203dpi ZPL. Confira uma etiqueta de teste antes de imprimir o restante.

O site publicado oferece esse mesmo pacote atualizado. Atualizar o site não substitui automaticamente o agente instalado no computador.

## Imprimir PDFs locais

1. No ícone do Agente GB ao lado do relógio, escolha **Imprimir PDFs locais**. A mesma opção aparece na janela de diagnóstico.
2. Selecione um ou vários PDFs do computador. Cada PDF pode ter várias páginas.
3. Escolha a impressora e a quantidade em **Cópias de cada PDF**. Por exemplo: um PDF com 10 páginas e 2 cópias imprime 20 páginas. Todos os arquivos selecionados usam essa quantidade.
4. Clique em **Confirmar e imprimir** uma vez para o lote inteiro. Não há confirmação por unidade. O diagnóstico mostra a preparação, o total de páginas e o progresso por arquivo.

Os arquivos ficam no computador. São preparados em preto e branco pelo Ghostscript e enviados pelo mesmo SumatraPDF do agente. Os PDFs originais não são alterados. Todos os arquivos são validados antes do primeiro envio à impressora; arquivos inválidos, protegidos por senha ou com páginas em branco são recusados.

O processo local é separado da conferência do site: não lê nem altera seu diário, não chama a API da loja, não dispensa unidades do checkout e não marca nenhum pedido como embalado. Continua funcionando sem conexão com a loja, desde que o agente já esteja instalado e configurado. A fila física da impressora é compartilhada normalmente pelo Windows.

Há um lote local por vez: até 50 PDFs de até 50 MB cada (250 MB somados), 1000 páginas no total antes das cópias e 10000 páginas contando as cópias. Se o lote for grande demais para preparar, divida os arquivos. A quantidade pode variar de 1 a 1000 cópias de cada PDF, respeitando o limite total.

Minimizar não interrompe a impressão. **Sair** espera o envio atual terminar e interrompe os PDFs restantes do lote local. Falha ou reinício não reenvia o lote automaticamente; confira a impressora e a fila do Windows antes de selecionar os arquivos novamente. O sucesso do comando confirma o envio pelo Sumatra, não prova a saída física do papel.

## Impressão e qualidade

A impressão voltou ao **SumatraPDF**, usado originalmente. Não usa Ghostscript mswinpr2 nem a ponte própria GDI para enviar trabalhos.

Antes do envio, o agente valida geração, tamanho e SHA-256 do PDF autorizado, renderiza uma cópia local a 300 DPI com limiar preto/branco e cria um PDF temporário com imagem de 1 bit, compressão sem perdas e interpolação desativada. O fundo claro fica branco em vez de virar retícula. Só o SumatraPDF recebe esse arquivo para imprimir, com os argumentos originais: ajuste ao papel, uma cópia e simplex. O PDF original no Firebase não muda.

Preparação em branco, arquivo inválido ou múltiplas páginas são recusados antes da impressão. O tamanho da página é preservado dentro do arredondamento de um pixel a 300 DPI; o ajuste final ao papel é feito pelo Sumatra/driver. Não muda densidade, firmware ou preferências permanentes da impressora.

O aceite automático exige que o comando de impressão do Sumatra termine sem erro e gere o recibo correspondente à tarefa, impressora e hashes do original/saída. Esse recibo **não é um ID do spooler nem prova física de papel impresso**. Sucesso do Ghostscript sozinho não autoriza embalagem. Confirme o resultado físico na impressora durante a homologação.

## Bipar, conferir e embalar

O leitor funciona como teclado e envia Enter após o rastreio. Cada unidade exige confirmação. O último clique envia a etiqueta; se houver várias para o rastreio, selecione a correta e use Imprimir etiqueta. Bipar repetidamente não confirma itens.

A conferência abre em janela flutuante. Minimizar preserva os itens. O pedido entra em Embalados após o recibo de envio do agente, sem virar Enviado. Reimpressão é explícita e preserva a contagem/data de embalagem.

Se a tentativa ficar incerta, use **Continuar bipando outros pedidos** ou Minimize. O campo volta a receber o leitor. A pendência fica no pedido original e aparece aos responsáveis. Bipar esse mesmo pedido retoma a pendência, sem imprimir outra cópia.

Para liberar outra tentativa daquele pedido, um responsável confere impressora/fila e escolhe **Não foi impressa**, no rodapé sempre visível. A confirmação registra a decisão; a observação escrita é opcional. Se faltarem unidades, os botões **Confirmar unidade** ficam disponíveis nessa tentativa liberada e a última confirmação envia a etiqueta. Se todas já estiverem conferidas, use **Tentar imprimir novamente**. Funciona também em tentativas antigas cujo prazo expirou, desde que o pedido não tenha mudado nem sido assumido por outra conferência. Se a etiqueta saiu, escolha **Etiqueta foi impressa**. Uma chamada ainda em andamento continua protegida contra envio concorrente na estação.

## Bandeja do Windows

O agente aparece ao lado do relógio ou dentro da seta de ícones ocultos. Minimizar e o X do diagnóstico escondem a janela da barra de tarefas, mantendo o agente em execução. Clique duas vezes no ícone ou use **Abrir diagnóstico** para ver o registro. **Copiar diagnóstico** copia as últimas linhas com URLs/tokens omitidos, sem criar um arquivo de logs permanente.

Use **Sair** no menu do ícone para encerrar. O agente termina a tarefa em andamento, preserva o recibo e depois fecha. Não mata o Sumatra nem interrompe uma impressão para minimizar. Se Sair for solicitado durante uma perda de conexão, o diário preserva a recuperação na próxima abertura. Abrir o atalho novamente traz o diagnóstico existente, sem iniciar outro agente.

Se a inicialização com o Windows estiver ativada, abre diretamente na bandeja. Uma falha ao iniciar o processo abre o diagnóstico em vez de desaparecer silenciosamente. Para atualizar, use Sair e aguarde encerrar; minimizar não basta. O atalho da área de trabalho passa a ser .lnk; Iniciar.cmd na pasta da instalação continua disponível como entrada de compatibilidade.

A interface usa Windows Forms/PowerShell já presentes no Windows 10/11. Não precisa instalar .NET SDK, Electron, serviço do Windows ou abrir porta local.

## Diagnóstico

O terminal mostra Tarefa recebida, impressora selecionada, PDF validado e SumatraPDF concluiu o envio. Aguardando tarefa significa que ainda não recebeu uma nova impressão do site; não é confirmação de uma impressão tentada. Se houver bloqueio por tarefa anterior ainda em andamento, o terminal informa isso.

Falhas mostram a etapa Preparacao (nenhum envio aconteceu) ou Envio ao Windows (saída física pode ser incerta). Copie a mensagem pelo diagnóstico da bandeja sem config.json ou PDFs de clientes. Impressora virtual que pede caminho para salvar não serve como destino silencioso.

Desconexão após envio repete apenas o recibo. Reinício durante submissão exige conferência física e não reimprime automaticamente. Atualizar o agente não reclassifica nem reenvia tentativas antigas.

## Segurança e manutenção

Usa somente HTTPS de saída, sem porta/servidor local. Token restrito à estação e diário ficam em %LOCALAPPDATA%\GBGrafica\PrintAgent, protegidos para o usuário Windows e SYSTEM. Temporários são removidos após confirmação. O download usa URL assinada de curta duração e nunca recebe o token da estação.

O funcionário precisa de checkout.operate para conferir, checkout.manage para configuração/resolução e checkout.bypass para solicitar pular conferência com senha. A autorização dura 15 minutos e não dispensa revisar quantidades ilegíveis. Não afeta geradores de PDFs, lotes, etiquetas salvas ou XLSX.

Para revogar, use o site. Não apague o diário pendente. Para desinstalar, use Sair na bandeja, revogue a estação e remova atalhos/pasta PrintAgent. O código legado windows-spool.ps1 permanece para diagnóstico; o agente atual não o chama para imprimir. Configurações antigas sem printEngine, com thermal ou com sumatra usam Sumatra + limpeza P&B. Não é preciso editar config.json. Instale todos os sete arquivos do ZIP, incluindo Bandeja.ps1 e local-print.mjs.

## Fontes dos programas

- SumatraPDF: https://www.sumatrapdfreader.org/download-free-pdf-viewer ; argumentos: https://www.sumatrapdfreader.org/docs/Command-line-arguments . ZIP oficial 3.6.1 x64: SHA-256 98b33a518d42986856d225064b0cd2d3643ecf78cbf84ab873d26cc51877a544.
- Ghostscript: https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/tag/gs10080 . Instalador 10.08 x64: SHA-256 52a91b8bf09298788d7a57b9206127026c23eacd75405f0a131e26dc381dce50. A janela de instalação oficial é necessária: https://artifex.com/blog/ghostscript-10.01.0-disabling-silent-install-option .

### Desempenho do checkout

A fila não aguarda o próximo bip. O agente consulta novas tarefas a cada 750 ms quando ocioso e segue imediatamente para a próxima após concluir o recibo. No diagnóstico, os tempos de consulta/reserva, download, limpeza/renderização, autorização, envio ao Windows e recibo aparecem em milissegundos (não incluem o tempo físico do papel). O novo servidor permite obter a URL do PDF junto da reserva; o agente continua compatível com o endpoint anterior.
