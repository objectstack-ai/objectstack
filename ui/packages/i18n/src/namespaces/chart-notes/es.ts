/**
 * Español (es) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/es.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const es = { … }` and `export default es`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const es = {
  chartNotes: {
    noType: "Este gráfico no indica ningún tipo de gráfico, así que no se dibujó nada.",
    unknownType: "El tipo de gráfico «{{type}}» no existe en la especificación, así que no se dibujó nada.",
    tabularType: "El tipo de gráfico «{{type}}» es tabular. Muéstrelo con los componentes data-table / pivot; un bloque de gráfico dibuja series.",
    xAxisAcross: "{{key}} es {{position}}, pero el eje x de este gráfico es horizontal y va arriba o abajo. Se dibuja abajo.",
    xAxisDown: "{{key}} es {{position}}, pero las categorías de este gráfico van de arriba abajo y su eje x va a la izquierda o a la derecha. Se dibuja a la izquierda.",
    yAxisUpLeft: "{{key}} es {{position}}, pero los ejes de valores de este gráfico son verticales y van a la izquierda o a la derecha. Este se dibuja a la izquierda.",
    yAxisUpRight: "{{key}} es {{position}}, pero los ejes de valores de este gráfico son verticales y van a la izquierda o a la derecha. Este se dibuja a la derecha.",
    yAxisAcrossBottom: "{{key}} es {{position}}, pero los ejes de valores de este gráfico son horizontales y van abajo o arriba. Este se dibuja abajo.",
    yAxisAcrossTop: "{{key}} es {{position}}, pero los ejes de valores de este gráfico son horizontales y van abajo o arriba. Este se dibuja arriba.",
    yAxisTakenLeft: "{{key}} es {{position}}, pero {{first}} ya está a la derecha, así que este eje se dibuja a la izquierda.",
    yAxisTakenRight: "{{key}} es {{position}}, pero {{first}} ya está a la izquierda, así que este eje se dibuja a la derecha.",
    yAxisTakenBottom: "{{key}} es {{position}}, pero {{first}} ya está arriba, así que este eje se dibuja abajo.",
    yAxisTakenTop: "{{key}} es {{position}}, pero {{first}} ya está abajo, así que este eje se dibuja arriba.",
    yAxisUndrawnOne: "{{entry}} no se dibuja: este gráfico dibuja un solo eje de valores, {{axis}}.",
    yAxisUndrawnUp: "{{entry}} no se dibuja: este gráfico dibuja como máximo dos ejes de valores, uno a cada lado.",
    yAxisUndrawnAcross: "{{entry}} no se dibuja: este gráfico dibuja como máximo dos ejes de valores, uno abajo y otro arriba.",
    undrawnFieldRight: "Cuando el gráfico no declara {{series}} ni {{categories}}, su campo {{field}} se traza con el eje de la derecha, {{axis}}.",
    undrawnFieldTop: "Cuando el gráfico no declara {{series}} ni {{categories}}, su campo {{field}} se traza con el eje de arriba, {{axis}}.",
    noCategoryField: "Este gráfico no puede trazar su eje de categorías: ninguna fila tiene un campo {{field}}.",
    noSeriesDeclared: "Este gráfico no puede trazar ninguna serie: no se declaró ninguna para su eje {{axis}}.",
    noSeriesReached: "Este gráfico no puede trazar ninguna serie: ninguna medida ni grupo llegó a su eje {{axis}}.",
    noSeriesField: "Este gráfico no puede trazar sus series: ninguna fila tiene un campo {{fields}}.",
    noScaleOneRow: "Este gráfico no tiene una escala con la que dibujar: su única fila no tiene un valor numérico para {{fields}}.",
    noScaleRows: "Este gráfico no tiene una escala con la que dibujar: ninguna de las {{total}} filas tiene un valor numérico para {{fields}}.",
    or: "o",
    nothingToSize: "Este gráfico no tiene nada que dimensionar: ninguna fila tiene {{fields}} mayor que cero.",
    unsizedRows: "{{count}} de {{total}} filas no tienen {{field}} mayor que cero. Este gráfico asigna el tamaño según el valor, así que esas filas no están dibujadas a escala.",
    unsizedRows_one: "{{count}} de {{total}} filas no tiene {{field}} mayor que cero. Este gráfico asigna el tamaño según el valor, así que esa fila no está dibujada a escala.",
    unsizedRows_many: "{{count}} de {{total}} filas no tienen {{field}} mayor que cero. Este gráfico asigna el tamaño según el valor, así que esas filas no están dibujadas a escala.",
    unsizedRows_other: "{{count}} de {{total}} filas no tienen {{field}} mayor que cero. Este gráfico asigna el tamaño según el valor, así que esas filas no están dibujadas a escala.",
    nothingToFlow: "Este gráfico no tiene ningún flujo que dibujar: ninguna fila tiene {{fields}} mayor que cero.",
    onePieSeries: "Un gráfico circular dibuja una sola serie y este contiene {{total}}: {{series}}. Dibujar solo la primera ocultaría las demás, así que no se dibuja ninguna.",
    oneDonutSeries: "Un gráfico de anillo dibuja una sola serie y este contiene {{total}}: {{series}}. Dibujar solo la primera ocultaría las demás, así que no se dibuja ninguna.",
    oneFunnelSeries: "Un gráfico de embudo dibuja una sola serie y este contiene {{total}}: {{series}}. Dibujar solo la primera ocultaría las demás, así que no se dibuja ninguna.",
    nothingToPlace: "Este gráfico no tiene ningún punto que colocar: ninguna fila tiene un número tanto en {{x}} como en {{y}}.",
    unplottedPoints: "En {{count}} de {{total}} filas falta un número en {{x}} o en {{y}}. Este gráfico dibuja por posición, así que esos puntos no se dibujan.",
    unplottedPoints_one: "En {{count}} de {{total}} filas falta un número en {{x}} o en {{y}}. Este gráfico dibuja por posición, así que ese punto no se dibuja.",
    unplottedPoints_many: "En {{count}} de {{total}} filas falta un número en {{x}} o en {{y}}. Este gráfico dibuja por posición, así que esos puntos no se dibujan.",
    unplottedPoints_other: "En {{count}} de {{total}} filas falta un número en {{x}} o en {{y}}. Este gráfico dibuja por posición, así que esos puntos no se dibujan.",
  },
};

export default es;
