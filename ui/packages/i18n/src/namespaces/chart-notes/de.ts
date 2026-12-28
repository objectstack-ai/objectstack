/**
 * Deutsch (de) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/de.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const de = { … }` and `export default de`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const de = {
  chartNotes: {
    noType: "Dieses Diagramm nennt keinen Diagrammtyp, daher wurde nichts gezeichnet.",
    unknownType: "Der Diagrammtyp „{{type}}“ ist kein Diagrammtyp der Spezifikation, daher wurde nichts gezeichnet.",
    tabularType: "Der Diagrammtyp „{{type}}“ ist tabellarisch. Stellen Sie ihn mit den Komponenten data-table / pivot dar; ein Diagrammblock zeichnet Datenreihen.",
    xAxisAcross: "{{key}} ist {{position}}, aber die x-Achse dieses Diagramms verläuft waagerecht und liegt daher oben oder unten. Sie wird unten gezeichnet.",
    xAxisDown: "{{key}} ist {{position}}, aber die Kategorien dieses Diagramms stehen untereinander, daher liegt die x-Achse links oder rechts. Sie wird links gezeichnet.",
    yAxisUpLeft: "{{key}} ist {{position}}, aber die Werteachsen dieses Diagramms verlaufen senkrecht und liegen daher links oder rechts. Diese Achse wird links gezeichnet.",
    yAxisUpRight: "{{key}} ist {{position}}, aber die Werteachsen dieses Diagramms verlaufen senkrecht und liegen daher links oder rechts. Diese Achse wird rechts gezeichnet.",
    yAxisAcrossBottom: "{{key}} ist {{position}}, aber die Werteachsen dieses Diagramms verlaufen waagerecht und liegen daher unten oder oben. Diese Achse wird unten gezeichnet.",
    yAxisAcrossTop: "{{key}} ist {{position}}, aber die Werteachsen dieses Diagramms verlaufen waagerecht und liegen daher unten oder oben. Diese Achse wird oben gezeichnet.",
    yAxisTakenLeft: "{{key}} ist {{position}}, aber {{first}} liegt bereits rechts, daher wird diese Achse links gezeichnet.",
    yAxisTakenRight: "{{key}} ist {{position}}, aber {{first}} liegt bereits links, daher wird diese Achse rechts gezeichnet.",
    yAxisTakenBottom: "{{key}} ist {{position}}, aber {{first}} liegt bereits oben, daher wird diese Achse unten gezeichnet.",
    yAxisTakenTop: "{{key}} ist {{position}}, aber {{first}} liegt bereits unten, daher wird diese Achse oben gezeichnet.",
    yAxisUndrawnOne: "{{entry}} wird nicht gezeichnet: Dieses Diagramm zeichnet nur eine Werteachse, {{axis}}.",
    yAxisUndrawnUp: "{{entry}} wird nicht gezeichnet: Dieses Diagramm zeichnet höchstens zwei Werteachsen, eine auf jeder Seite.",
    yAxisUndrawnAcross: "{{entry}} wird nicht gezeichnet: Dieses Diagramm zeichnet höchstens zwei Werteachsen, eine unten und eine oben.",
    undrawnFieldRight: "Wenn das Diagramm weder {{series}} noch {{categories}} deklariert, wird das Feld {{field}} an der rechten Achse {{axis}} gezeichnet.",
    undrawnFieldTop: "Wenn das Diagramm weder {{series}} noch {{categories}} deklariert, wird das Feld {{field}} an der oberen Achse {{axis}} gezeichnet.",
    noCategoryField: "Dieses Diagramm kann seine Kategorieachse nicht zeichnen: Keine Zeile hat ein Feld {{field}}.",
    noSeriesDeclared: "Dieses Diagramm kann keine Datenreihe zeichnen: Für die Achse {{axis}} wurde keine deklariert.",
    noSeriesReached: "Dieses Diagramm kann keine Datenreihe zeichnen: Keine Kennzahl und keine Gruppe hat die Achse {{axis}} erreicht.",
    noSeriesField: "Dieses Diagramm kann seine Datenreihen nicht zeichnen: Keine Zeile hat ein Feld {{fields}}.",
    noScaleOneRow: "Dieses Diagramm hat keine Skala zum Zeichnen: Die einzige Zeile hat keinen Zahlenwert für {{fields}}.",
    noScaleRows: "Dieses Diagramm hat keine Skala zum Zeichnen: Keine der {{total}} Zeilen hat einen Zahlenwert für {{fields}}.",
    or: "oder",
    nothingToSize: "Dieses Diagramm hat nichts, was sich nach Größe zeichnen lässt: In keiner Zeile ist {{fields}} größer als null.",
    unsizedRows: "Bei {{count}} von {{total}} Zeilen ist {{field}} nicht größer als null. Dieses Diagramm richtet die Größe nach dem Wert, daher sind diese Zeilen nicht maßstäblich gezeichnet.",
    unsizedRows_one: "Bei {{count}} von {{total}} Zeilen ist {{field}} nicht größer als null. Dieses Diagramm richtet die Größe nach dem Wert, daher ist diese Zeile nicht maßstäblich gezeichnet.",
    unsizedRows_other: "Bei {{count}} von {{total}} Zeilen ist {{field}} nicht größer als null. Dieses Diagramm richtet die Größe nach dem Wert, daher sind diese Zeilen nicht maßstäblich gezeichnet.",
    nothingToFlow: "Dieses Diagramm hat keinen Fluss zum Zeichnen: In keiner Zeile ist {{fields}} größer als null.",
    onePieSeries: "Ein Kreisdiagramm zeichnet eine Datenreihe, dieses Diagramm enthält aber {{total}}: {{series}}. Nur die erste zu zeichnen würde die anderen verbergen, daher wird keine gezeichnet.",
    oneDonutSeries: "Ein Ringdiagramm zeichnet eine Datenreihe, dieses Diagramm enthält aber {{total}}: {{series}}. Nur die erste zu zeichnen würde die anderen verbergen, daher wird keine gezeichnet.",
    oneFunnelSeries: "Ein Trichterdiagramm zeichnet eine Datenreihe, dieses Diagramm enthält aber {{total}}: {{series}}. Nur die erste zu zeichnen würde die anderen verbergen, daher wird keine gezeichnet.",
    nothingToPlace: "Dieses Diagramm hat keine Punkte zum Platzieren: Keine Zeile enthält sowohl für {{x}} als auch für {{y}} eine Zahl.",
    unplottedPoints: "Bei {{count}} von {{total}} Zeilen fehlt eine Zahl für {{x}} oder {{y}}. Dieses Diagramm zeichnet nach Position, daher sind diese Punkte nicht gezeichnet.",
    unplottedPoints_one: "Bei {{count}} von {{total}} Zeilen fehlt eine Zahl für {{x}} oder {{y}}. Dieses Diagramm zeichnet nach Position, daher ist dieser Punkt nicht gezeichnet.",
    unplottedPoints_other: "Bei {{count}} von {{total}} Zeilen fehlt eine Zahl für {{x}} oder {{y}}. Dieses Diagramm zeichnet nach Position, daher sind diese Punkte nicht gezeichnet.",
  },
};

export default de;
