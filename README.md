# RevisaStruct

Revisor local de PDFs do OpenStruct para pranchas, memórias de cálculo e outros documentos técnicos.

Use o [RevisaStruct no navegador](https://revisastruct-openstruct.vercel.app/) ou abra a [página do aplicativo no OpenStruct](https://www.openstruct.com.br/apps/revisastruct) para instalar pelo Launcher ou baixar para Windows e Linux. As [notas da versão 0.3.0](.github/release-notes/v0.3.0.md) explicam as mudanças e a compatibilidade com as revisões anteriores.

Siga os [roteiros de revisão de uma prancha e de uma memória de cálculo](docs/roteiros-de-revisao.md) para praticar a devolutiva completa com PDFs sintéticos.

## Uso

Abra um PDF, selecione uma ferramenta e marque a página. Registre comentários e respostas sucessivas no painel de apontamentos. Use **Verificar** para marcar o atendimento e **Reabrir** para retomar a pendência. Salve em `.revisa` para transportar o PDF original e continuar editando. Use **Exportar PDF comentado** para compartilhar as pranchas com marcações e o relatório de apontamentos anexo. **Exportar relatório avulso** gera somente o relatório, com os apontamentos e seus recortes. O PDF de origem é preservado.

Ao reabrir um documento com alterações recuperáveis, escolha restaurar ou descartar o rascunho. Os checkpoints ficam no navegador ou no aplicativo, sem duplicar o PDF de origem. O texto em edição no comentário, na chamada e nos campos válidos de triagem pode ser recuperado até o último checkpoint. Use **Adicionar resposta** para registrar a resposta e **Salvar revisão** para guardar uma cópia que possa ser reaberta e compartilhada.

Antes de exportar, escolha a devolutiva integral ou filtre por situação, páginas físicas ou apontamentos. A prévia informa quantos itens vão sair e permite incluir marcas livres. O PDF comentado filtrado inclui as folhas dos itens selecionados com seus rótulos de origem. O relatório avulso reúne os textos e recortes dos itens selecionados.

Em **Apontamentos → Configurar campos**, use **Usar exemplo de triagem** para criar as colunas Disciplina, Prioridade, Responsável e Prazo. Você também pode criar campos de texto, seleção de opções ou data. Preencha os valores no editor do apontamento e use **Filtrar pelos campos** ou **Ordenar por** na triagem. Mova, renomeie ou oculte uma coluna enquanto mantém os valores. Ao excluir um campo preenchido, o aplicativo informa quantos apontamentos perderão aquele valor.

Use **Revisor** na barra superior para informar seu nome neste navegador ou nesta instalação. O nome vale apenas para marcas, apontamentos e intervenções feitos dali em diante. Assim, quem responder a uma revisão recebe crédito pela resposta, sem substituir o autor original do apontamento. O painel e o relatório mostram as respostas e mudanças de situação com seus autores e datas em UTC. Ao adicionar uma resposta a um apontamento aberto, a situação passa a **Respondido**. Nome e data que não foram registrados aparecem como desconhecidos, inclusive em arquivos antigos.

O texto do relatório usa Liberation Sans incorporada, com suporte pesquisável a acentos, Ø, γ e outros caracteres presentes na fonte. Quando uma linha contém glifos externos à fonte, ela é renderizada como imagem com as fontes do dispositivo e fica fora da busca e da seleção. Os recortes são imagens nas duas saídas e identificam a página de origem. Marcas distantes recebem recortes separados quando reunidas perderiam legibilidade. Uma marca extensa pode aparecer em uma visão geral e em recortes dos extremos.

Em **Chamada**, escreva o texto da caixa e clique no alvo ou arraste do alvo até onde deseja colocar a caixa. No modo **Selecionar**, arraste o corpo da caixa sem mover a ponta. Use a alça da ponta para trocar o alvo, as alças dos cantos para redimensionar e o campo **Texto da caixa da chamada** no painel para editar a inscrição sem mudar o comentário do apontamento. Para deixar a seta visível, posicione a caixa sem cobrir o alvo. O texto quebra em linhas sobre um fundo opaco e é reproduzido na exportação. As caixas criadas no app não podem ser reduzidas abaixo de 16% × 8% do lado menor da folha. Arquivos com caixas menores já existentes continuam abrindo.

### Teclado e janelas estreitas

- Use **Tab** e **Shift+Tab** para navegar entre os controles. Pressione **Enter** sobre um resultado do painel para abrir o apontamento e focar o comentário. Para enviar uma resposta, use **Adicionar resposta**.
- Com a folha principal em foco, use **L** para Ler, **V** para Selecionar, **S** para Seta e **D** para Destaque. Os atalhos de uma letra não atuam enquanto você escreve, usa um seletor ou tem um diálogo aberto. **Ctrl+Z** desfaz e **Ctrl+Shift+Z** refaz alterações quando o foco não está em um campo de edição. No macOS, use **⌘** no lugar de Ctrl.
- Em janelas pequenas, use **Documento**, **Apontamentos** e, quando aberta, **Comparação** para trocar de painel. As barras de comandos podem ser roladas na horizontal. **Esc** fecha a navegação por miniaturas ou sumário quando o foco está nesse painel e volta ao botão de abertura.

## Biblioteca de ferramentas

- Os controles de **Próxima marca** afetam o próximo desenho feito com a ferramenta. Para alterar uma marca já criada, selecione-a na folha ou no painel, ajuste **Aparência da marca selecionada** e use **Aplicar à marca**. A edição não altera a próxima marca. Os ajustes ficam no arquivo de revisão e aparecem no PDF exportado.
- Em **Biblioteca**, use **Guardar estilo da ferramenta** para reutilizar a aparência da próxima marca. Para reutilizar a aparência já aplicada a uma marca, use **Guardar estilo na biblioteca** no painel da marca selecionada.
- Para guardar uma composição, desenhe a primeira marca em **Novo apontamento** e use **Adicionar a R-…** para os próximos traços. Para criar uma chamada, arraste da ponta da seta até a posição da caixa. Em **Biblioteca**, escolha **Guardar modelo do apontamento**. As marcas da página atual formam o modelo. Opcionalmente, digite um comentário padrão e inclua os textos das chamadas.
- Para reaplicar um estilo, abra a biblioteca e selecione o item. Para usar um modelo, selecione-o e clique na folha para posicionar o primeiro ponto da composição. Cada aplicação cria um apontamento novo. Autor, respostas e situação começam como em uma revisão nova.
- A biblioteca é local ao perfil. Use **Exportar kit** e **Importar kit** para transferir a lista ordenada entre instalações. A importação apresenta os itens antes de salvar. Para nomes em conflito, é possível manter, substituir ou importar com outro nome.

O kit `.revisakit` é JSON UTF-8 com `format: "revisastruct-kit"`, `version: 1` e a lista `items`. Modelos guardam geometria relativa ao primeiro ponto, em unidades do menor lado da página visível, e os textos escolhidos. A biblioteca ocupa até 1 MiB e é armazenada independentemente dos arquivos `.revisa`.

## Referências no PDF

Selecione um apontamento e use **Adicionar referência** para indicar outra página ou detalhe, com uma descrição e, se necessário, uma região delimitada na folha. Use a posição física da página no PDF, mesmo quando a folha tem um rótulo. Clique em uma referência para visitar o local e em **Ir ao local principal** para voltar. Remover uma referência não altera as marcas nem cria outra pendência. As referências também aparecem em texto no relatório.

## Formato .revisa

O arquivo começa com 8 bytes ASCII que identificam a versão. Os 4 bytes seguintes guardam o comprimento do JSON em bytes, como inteiro sem sinal em ordem big-endian. Depois vêm o JSON em UTF-8 e os bytes originais do PDF até o fim do arquivo.

O formato `REVISA02` guarda os apontamentos e a geometria separadamente.

```json
{
  "name": "Prancha.pdf",
  "lastFindingId": 7,
  "lastMarkId": 13,
  "findings": [
    { "id": 7, "page": 2, "author": "Lúcia", "comment": "Conferir a ancoragem", "reply": "", "status": "Aberto" }
  ],
  "marks": [
    { "id": 11, "findingId": 7, "page": 2, "kind": "Nuvem", "points": [[0.1, 0.2], [0.3, 0.4]] },
    { "id": 12, "findingId": 7, "page": 2, "kind": "Seta", "points": [[0.5, 0.3], [0.3, 0.4]] },
    { "id": 13, "findingId": null, "page": 3, "kind": "Seta", "points": [[0.2, 0.2], [0.3, 0.3]] }
  ]
}
```

- Um apontamento tem página principal, autor, comentário, resposta e situação. Seu `id` define a referência que aparece no painel e no relatório, como `R-07`. Ele pode ter várias marcas, inclusive em outras páginas, ou ficar sem marcas.
- Uma marca tem seu próprio `id` e página. O campo `findingId` liga a marca a um apontamento ou contém `null` quando ela é livre. O PDF exportado inclui as marcas livres e o relatório lista os apontamentos.
- A aparência opcional `style` guarda a cor hexadecimal, a espessura e a opacidade de cada marca. Em uma `Chamada`, `points` guarda a ponta e os dois cantos da caixa de texto. O campo `text` guarda o conteúdo da caixa. Marcas antigas usam a aparência padrão da ferramenta.
- As páginas começam em 1. Os pontos são frações de 0 a 1, com origem no canto superior esquerdo da área visível da página após aplicar seu recorte e sua rotação.
- Cada contador guarda o maior ID atribuído no seu conjunto. Novos IDs partem do contador correspondente, inclusive depois de excluir ou desfazer e reabrir a revisão.

Arquivos `REVISA01` da 0.1.0 são convertidos em memória ao abrir. Cada item passa a ser um apontamento e uma marca vinculada, com o mesmo número, página e conteúdo. Ao salvar sem acrescentar dados mais recentes, o aplicativo grava em `REVISA02`. Para continuar usando a 0.1.0 com a mesma revisão, mantenha uma cópia do arquivo `REVISA01`.

Quando não há metadados de autoria ou referências internas, o arquivo usa `REVISA03` se contém um destaque criado pela seleção de texto. A marca do tipo `Destaque` inclui `textAnchor.quote` com a citação e `textAnchor.rects` com os recortes `[esquerda, topo, direita, base]` em frações da página exibida. Sem destaque de texto, o arquivo usa `REVISA02`.

Revisões com referências internas e sem os novos metadados de autoria usam `REVISA04`. Cada apontamento pode incluir `references` com entradas que guardam `page`, `description` e, opcionalmente, `region` em frações da página exibida, na ordem `[esquerda, topo, direita, base]`.

Revisões com os novos metadados de autoria usam `REVISA05`. O campo `createdAt` guarda a criação do apontamento ou da marca. As marcas também guardam `author`. Alterações nos campos de comentário, resposta e situação geram entradas em `events` com autor, horário (`at`), campo e valores anterior e atual. Quando registrada, a autoria da resposta atual também fica em `replyAttribution`. A conversa usa a ordem de `events`, com `reply` para a última resposta e para recuperar respostas anteriores em arquivos legados. Uma mudança de situação também pode guardar a justificativa em `reason`. As novas datas são gravadas em ISO 8601 com `Z` (UTC). As revisões `REVISA01` a `REVISA04` continuam abrindo e não ganham autoria ou datas de que não haja registro. Para abrir um arquivo salvo como `REVISA05`, use uma versão que suporte esse formato.

Revisões com decisões acompanhadas de evidência externa ou conversas reunidas ao agrupar apontamentos usam `REVISA06`. A entrada de situação guarda `evidence` com o nome registrado do PDF comparado, seu SHA-256, o número físico da página e a região em frações da folha exibida. Quando a evidência abrange a página inteira, a região é `null`. Para reabrir a evidência, carregue o mesmo conteúdo do PDF comparado, mesmo que o arquivo tenha sido renomeado ou movido. Em um grupo reunido, `replyHistory` separa as mensagens e registra a referência de origem das respostas transferidas, sem inventar autoria ou data em arquivos legados. Use uma versão que suporte `REVISA06` para abrir esses arquivos.

Revisões que usam campos personalizados gravam em `REVISA07`. Cada definição em `customFields` tem um ID estável, um tipo e uma posição na lista. Os valores de cada apontamento ficam em `fieldValues`, associados a esses IDs. O contador `lastCustomFieldId` reserva a numeração utilizada.

Para comentar texto, selecione o trecho no modo **Ler** e clique em **Comentar seleção de texto**. Em páginas digitalizadas, a ferramenta **Destaque** continua disponível para marcar uma região.

Na ferramenta **Distância**, clique em **Calibrar folha** e arraste entre os extremos de uma cota conhecida. Informe a distância real, a unidade e, se desejar, a referência usada. Escolha a unidade e as casas decimais da medição e arraste o segmento na folha. A medição pode ser livre ou vinculada a um apontamento. Para ajustar o segmento, mova suas alças no modo **Selecionar**.

Cada medição guarda a calibração usada na criação. Ao recalibrar, a nova escala vale para as próximas medições da folha. A devolutiva registra o valor, a unidade, a precisão e a origem da escala. Para reutilizar a aparência, guarde um estilo na biblioteca. Revisões com calibrações usam `REVISA07`. Versões anteriores sem suporte a `REVISA07` não reabrem esses arquivos. Para compartilhar apenas para leitura nesses casos, exporte um PDF comentado e mantenha o `.revisa` como cópia editável.

## Desenvolvimento

Use Node 22.13+ e npm. Execute `npm ci`, `npm run check` e `npm run build`. Para usar no navegador, execute `npm run dev`. A versão desktop utiliza Tauri 2. Com os pré-requisitos do Tauri instalados, execute `npm run desktop:dev` ou `npm run desktop:build`.

## Teste de exportação

Instale o Poppler com `pdftoppm` e `pdftotext` no PATH (pacote `poppler-utils` no Ubuntu). Depois de `npm ci`, execute `npm run check:export`. A mesma checagem roda no GitHub Actions.

O teste gera um PDF com folhas A1 e A4, recortes deslocados e rotações de 0°, 90°, 180° e 270°. Compara a ponta visível de cada seta com o alvo do PDF original. O limite é de 4 px a 72 dpi efetivos (cerca de 1,41 mm), incluindo a espessura da ponta e a rasterização. Em páginas com `UserUnit`, a escala efetiva é calculada com a largura rasterizada e a dimensão física da folha. O teste também compara o texto extraído e confirma que os bytes de origem permanecem idênticos.

## Aceitação pelo navegador

Com o Poppler no PATH e as dependências instaladas por `npm ci`, execute:

```sh
npx playwright install chromium --only-shell
npm run build
npm run check:e2e
```

O cenário gera uma prancha e uma memória de cálculo sintéticas. Sessões independentes fazem os papéis de Ana e Bruno, trocam o `.revisa`, registram a conferência da R01 e geram as duas saídas PDF. O Poppler confere o texto e a posição da marca gráfica na saída fora do aplicativo. Não é necessária conta, servidor remoto ou massa de teste real.

A aceitação roda nos pull requests e na `master`. Se falhar, baixe o artefato `revisastruct-aceitacao` no GitHub Actions e abra o `trace.zip` com `npx playwright show-trace caminho/trace.zip`. As etapas têm nomes do fluxo de trabalho. A pasta `test-results/` também guarda os arquivos gerados antes da falha.

## Homologação de documentos grandes

Em Linux, com Node, Chromium e Poppler instalados como acima, execute `npm run build` e `npm run bench:pdf`. O cenário mede abertura, zoom, troca de página, marcação, busca, salvamento, prévia e exportação em pranchas A1/A0, memória de 180 páginas e revisão densa. O [relatório da #30](docs/benchmarks/pdf-0.3.0.md) registra as cargas, os resultados e a comparação com um orçamento da própria máquina.
