/**
 * Português (Brasil) (pt-BR) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/pt-BR.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const pt = { … }` and `export default pt`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const pt = {
  chartNotes: {
    noType: "Este gráfico não informa um tipo de gráfico, então nada foi desenhado.",
    unknownType: "O tipo de gráfico “{{type}}” não existe na especificação, então nada foi desenhado.",
    tabularType: "O tipo de gráfico “{{type}}” é tabular. Exiba-o com os componentes data-table / pivot; um bloco de gráfico desenha séries.",
    xAxisAcross: "{{key}} é {{position}}, mas o eixo x deste gráfico é horizontal e fica em cima ou embaixo. Ele foi desenhado embaixo.",
    xAxisDown: "{{key}} é {{position}}, mas as categorias deste gráfico ficam uma abaixo da outra e o eixo x fica à esquerda ou à direita. Ele foi desenhado à esquerda.",
    yAxisUpLeft: "{{key}} é {{position}}, mas os eixos de valores deste gráfico são verticais e ficam à esquerda ou à direita. Este foi desenhado à esquerda.",
    yAxisUpRight: "{{key}} é {{position}}, mas os eixos de valores deste gráfico são verticais e ficam à esquerda ou à direita. Este foi desenhado à direita.",
    yAxisAcrossBottom: "{{key}} é {{position}}, mas os eixos de valores deste gráfico são horizontais e ficam embaixo ou em cima. Este foi desenhado embaixo.",
    yAxisAcrossTop: "{{key}} é {{position}}, mas os eixos de valores deste gráfico são horizontais e ficam embaixo ou em cima. Este foi desenhado em cima.",
    yAxisTakenLeft: "{{key}} é {{position}}, mas {{first}} já está à direita, então este eixo foi desenhado à esquerda.",
    yAxisTakenRight: "{{key}} é {{position}}, mas {{first}} já está à esquerda, então este eixo foi desenhado à direita.",
    yAxisTakenBottom: "{{key}} é {{position}}, mas {{first}} já está em cima, então este eixo foi desenhado embaixo.",
    yAxisTakenTop: "{{key}} é {{position}}, mas {{first}} já está embaixo, então este eixo foi desenhado em cima.",
    yAxisUndrawnOne: "{{entry}} não foi desenhado: este gráfico desenha um único eixo de valores, {{axis}}.",
    yAxisUndrawnUp: "{{entry}} não foi desenhado: este gráfico desenha no máximo dois eixos de valores, um de cada lado.",
    yAxisUndrawnAcross: "{{entry}} não foi desenhado: este gráfico desenha no máximo dois eixos de valores, um embaixo e outro em cima.",
    undrawnFieldRight: "Quando o gráfico não declara {{series}} nem {{categories}}, o campo {{field}} é traçado pelo eixo da direita, {{axis}}.",
    undrawnFieldTop: "Quando o gráfico não declara {{series}} nem {{categories}}, o campo {{field}} é traçado pelo eixo de cima, {{axis}}.",
    noCategoryField: "Este gráfico não consegue traçar o eixo de categorias: nenhuma linha tem um campo {{field}}.",
    noSeriesDeclared: "Este gráfico não consegue traçar nenhuma série: nenhuma foi declarada para o eixo {{axis}}.",
    noSeriesReached: "Este gráfico não consegue traçar nenhuma série: nenhuma medida nem grupo chegou ao eixo {{axis}}.",
    noSeriesField: "Este gráfico não consegue traçar suas séries: nenhuma linha tem um campo {{fields}}.",
    noScaleOneRow: "Este gráfico não tem uma escala para desenhar: a única linha não tem um valor numérico para {{fields}}.",
    noScaleRows: "Este gráfico não tem uma escala para desenhar: nenhuma das {{total}} linhas tem um valor numérico para {{fields}}.",
    or: "ou",
    nothingToSize: "Este gráfico não tem nada para dimensionar: nenhuma linha tem {{fields}} acima de zero.",
    unsizedRows: "{{count}} de {{total}} linhas não têm {{field}} acima de zero. Este gráfico define o tamanho pelo valor, então essas linhas não estão desenhadas em escala.",
    unsizedRows_one: "{{count}} de {{total}} linhas não tem {{field}} acima de zero. Este gráfico define o tamanho pelo valor, então essa linha não está desenhada em escala.",
    unsizedRows_many: "{{count}} de {{total}} linhas não têm {{field}} acima de zero. Este gráfico define o tamanho pelo valor, então essas linhas não estão desenhadas em escala.",
    unsizedRows_other: "{{count}} de {{total}} linhas não têm {{field}} acima de zero. Este gráfico define o tamanho pelo valor, então essas linhas não estão desenhadas em escala.",
    nothingToFlow: "Este gráfico não tem nenhum fluxo para desenhar: nenhuma linha tem {{fields}} acima de zero.",
    onePieSeries: "Um gráfico de pizza desenha uma única série, e este contém {{total}}: {{series}}. Desenhar só a primeira esconderia as outras, então nenhuma foi desenhada.",
    oneDonutSeries: "Um gráfico de rosca desenha uma única série, e este contém {{total}}: {{series}}. Desenhar só a primeira esconderia as outras, então nenhuma foi desenhada.",
    oneFunnelSeries: "Um gráfico de funil desenha uma única série, e este contém {{total}}: {{series}}. Desenhar só a primeira esconderia as outras, então nenhuma foi desenhada.",
    nothingToPlace: "Este gráfico não tem nenhum ponto para posicionar: nenhuma linha tem um número tanto em {{x}} quanto em {{y}}.",
    unplottedPoints: "Em {{count}} de {{total}} linhas falta um número em {{x}} ou em {{y}}. Este gráfico desenha por posição, então esses pontos não foram desenhados.",
    unplottedPoints_one: "Em {{count}} de {{total}} linhas falta um número em {{x}} ou em {{y}}. Este gráfico desenha por posição, então esse ponto não foi desenhado.",
    unplottedPoints_many: "Em {{count}} de {{total}} linhas falta um número em {{x}} ou em {{y}}. Este gráfico desenha por posição, então esses pontos não foram desenhados.",
    unplottedPoints_other: "Em {{count}} de {{total}} linhas falta um número em {{x}} ou em {{y}}. Este gráfico desenha por posição, então esses pontos não foram desenhados.",
  },
};

export default pt;
