# Agente GB — checkout de pedidos

Windows 10/11 de 64 bits, impressora instalada pelo driver Windows (USB ou rede).

## Instalar ou atualizar

1. Publique a atualização do site. Em Gerar PDF > Checkout de pedidos > Configurar checkout e estações, baixe o agente atual.
2. Extraia o ZIP completo e feche o agente antigo. Execute **Instalar.cmd**. Não apague config.json nem journal.json. Uma pendência não impede a atualização com o agente fechado: o diário é preservado e nenhuma impressão antiga é repetida automaticamente.
3. O instalador baixa Node 22 e SumatraPDF portátil oficial 3.6.1 x64, verificando SHA-256. Ghostscript x64 10.08 ou superior somente prepara o arquivo preto e branco. Se necessário, o instalador baixa/verifica o instalador oficial e abre sua janela; conclua a instalação. O ZIP do agente não contém executáveis de terceiros.
4. Pareamento existente é preservado. Na primeira instalação, gere uma estação no site e informe o código de uso único (10 minutos). Não precisa chave Firebase nem certificado QZ.
5. O instalador abre o agente. Confirme **Agente GB 2026.12.01.4** e **SumatraPDF + limpeza P&B** no terminal. O atalho Iniciar Agente GB serve para as próximas vezes. Mantenha a janela aberta/minimizada.
6. No driver Windows, configure o tamanho real da etiqueta e a orientação. No site, escolha a estação e a impressora corretas, por exemplo ZDesigner ZD220-203dpi ZPL. Confira uma etiqueta de teste antes de imprimir o restante.

O site publicado oferece esse mesmo pacote atualizado. Atualizar o site não substitui automaticamente o agente instalado no computador.

## Impressão e qualidade

A impressão voltou ao **SumatraPDF**, usado originalmente. Não usa Ghostscript mswinpr2 nem a ponte própria GDI para enviar trabalhos.

Antes do envio, o agente valida geração, tamanho e SHA-256 do PDF autorizado, renderiza uma cópia local a 300 DPI com limiar preto/branco e cria um PDF temporário com imagem de 1 bit, compressão sem perdas e interpolação desativada. O fundo claro fica branco em vez de virar retícula. Só o SumatraPDF recebe esse arquivo para imprimir, com os argumentos originais: ajuste ao papel, uma cópia e simplex. O PDF original no Firebase não muda.

Preparação em branco, arquivo inválido ou múltiplas páginas são recusados antes da impressão. O tamanho da página é preservado dentro do arredondamento de um pixel a 300 DPI; o ajuste final ao papel é feito pelo Sumatra/driver. Não muda densidade, firmware ou preferências permanentes da impressora.

O aceite automático exige que o comando de impressão do Sumatra termine sem erro e gere o recibo correspondente à tarefa, impressora e hashes do original/saída. Esse recibo **não é um ID do spooler nem prova física de papel impresso**. Sucesso do Ghostscript sozinho não autoriza embalagem. Confirme o resultado físico na impressora durante a homologação.

## Bipar, conferir e embalar

O leitor funciona como teclado e envia Enter após o rastreio. Cada unidade exige confirmação. O último clique envia a etiqueta; se houver várias para o rastreio, selecione a correta e use Imprimir etiqueta. Bipar repetidamente não confirma itens.

A conferência abre em janela flutuante. Minimizar preserva os itens. O pedido entra em Embalados após o recibo de envio do agente, sem virar Enviado. Reimpressão é explícita e preserva a contagem/data de embalagem.

Se a tentativa ficar incerta, use **Continuar bipando outros pedidos** ou Minimize. O campo volta a receber o leitor. A pendência fica no pedido original e aparece aos responsáveis. Bipar esse mesmo pedido retoma a pendência, sem imprimir outra cópia.

Para liberar outra tentativa daquele pedido, um responsável confere impressora/fila, informa o registro e escolhe **Não foi impressa**. Depois usa **Tentar imprimir novamente**. Se a etiqueta saiu, escolhe **Etiqueta foi impressa**. Não confirme impressão que não ocorreu. Uma chamada ainda em andamento, sem encerramento pelo agente, continua protegida contra envio concorrente na estação.

## Diagnóstico

O terminal mostra Tarefa recebida, impressora selecionada, PDF validado e SumatraPDF concluiu o envio. Aguardando tarefa significa que ainda não recebeu uma nova impressão do site; não é confirmação de uma impressão tentada. Se houver bloqueio por tarefa anterior ainda em andamento, o terminal informa isso.

Falhas mostram a etapa Preparacao (nenhum envio aconteceu) ou Envio ao Windows (saída física pode ser incerta). Copie a mensagem para diagnóstico sem tokens, config.json ou PDFs de clientes. Impressora virtual que pede caminho para salvar não serve como destino silencioso.

Desconexão após envio repete apenas o recibo. Reinício durante submissão exige conferência física e não reimprime automaticamente. Atualizar o agente não reclassifica nem reenvia tentativas antigas.

## Segurança e manutenção

Usa somente HTTPS de saída, sem porta/servidor local. Token restrito à estação e diário ficam em %LOCALAPPDATA%\GBGrafica\PrintAgent, protegidos para o usuário Windows e SYSTEM. Temporários são removidos após confirmação. O download usa URL assinada de curta duração e nunca recebe o token da estação.

O funcionário precisa de checkout.operate para conferir, checkout.manage para configuração/resolução e checkout.bypass para solicitar pular conferência com senha. A autorização dura 15 minutos e não dispensa revisar quantidades ilegíveis. Não afeta geradores de PDFs, lotes, etiquetas salvas ou XLSX.

Para revogar, use o site. Não apague o diário pendente. Para desinstalar, feche o agente, revogue a estação e remova atalhos/pasta PrintAgent. O código legado windows-spool.ps1 permanece para diagnóstico; o agente .4 não o chama para imprimir. Configurações antigas sem printEngine, com thermal ou com sumatra usam Sumatra + limpeza P&B. Não é preciso editar config.json.

## Fontes dos programas

- SumatraPDF: https://www.sumatrapdfreader.org/download-free-pdf-viewer ; argumentos: https://www.sumatrapdfreader.org/docs/Command-line-arguments . ZIP oficial 3.6.1 x64: SHA-256 98b33a518d42986856d225064b0cd2d3643ecf78cbf84ab873d26cc51877a544.
- Ghostscript: https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/tag/gs10080 . Instalador 10.08 x64: SHA-256 52a91b8bf09298788d7a57b9206127026c23eacd75405f0a131e26dc381dce50. A janela de instalação oficial é necessária: https://artifex.com/blog/ghostscript-10.01.0-disabling-silent-install-option .
