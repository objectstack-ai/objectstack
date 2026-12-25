/**
 * 한국어 (ko) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ko.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const ko = { … }` and `export default ko`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ko = {
  chartNotes: {
    noType: "이 차트에 차트 유형이 지정되지 않아 아무것도 그리지 않았습니다.",
    unknownType: "차트 유형 “{{type}}”은(는) 사양에 없는 유형이라 아무것도 그리지 않았습니다.",
    tabularType: "차트 유형 “{{type}}”은(는) 표 형식입니다. data-table / pivot 구성 요소로 표시하세요. 차트 블록은 계열 차트를 그립니다.",
    xAxisAcross: "{{key}} 값은 {{position}}인데, 이 차트의 x축은 가로 방향이라 위쪽이나 아래쪽에만 놓입니다. 아래쪽에 그렸습니다.",
    xAxisDown: "{{key}} 값은 {{position}}인데, 이 차트의 범주는 세로로 나열되어 x축이 왼쪽이나 오른쪽에만 놓입니다. 왼쪽에 그렸습니다.",
    yAxisUpLeft: "{{key}} 값은 {{position}}인데, 이 차트의 값 축은 세로 방향이라 왼쪽이나 오른쪽에만 놓입니다. 왼쪽에 그렸습니다.",
    yAxisUpRight: "{{key}} 값은 {{position}}인데, 이 차트의 값 축은 세로 방향이라 왼쪽이나 오른쪽에만 놓입니다. 오른쪽에 그렸습니다.",
    yAxisAcrossBottom: "{{key}} 값은 {{position}}인데, 이 차트의 값 축은 가로 방향이라 아래쪽이나 위쪽에만 놓입니다. 아래쪽에 그렸습니다.",
    yAxisAcrossTop: "{{key}} 값은 {{position}}인데, 이 차트의 값 축은 가로 방향이라 아래쪽이나 위쪽에만 놓입니다. 위쪽에 그렸습니다.",
    yAxisTakenLeft: "{{key}} 값은 {{position}}인데, {{first}} 축이 이미 오른쪽에 있어 이 축은 왼쪽에 그렸습니다.",
    yAxisTakenRight: "{{key}} 값은 {{position}}인데, {{first}} 축이 이미 왼쪽에 있어 이 축은 오른쪽에 그렸습니다.",
    yAxisTakenBottom: "{{key}} 값은 {{position}}인데, {{first}} 축이 이미 위쪽에 있어 이 축은 아래쪽에 그렸습니다.",
    yAxisTakenTop: "{{key}} 값은 {{position}}인데, {{first}} 축이 이미 아래쪽에 있어 이 축은 위쪽에 그렸습니다.",
    yAxisUndrawnOne: "{{entry}} 축은 그리지 않았습니다. 이 차트가 그리는 값 축은 {{axis}} 하나입니다.",
    yAxisUndrawnUp: "{{entry}} 축은 그리지 않았습니다. 이 차트는 값 축을 양쪽에 하나씩, 최대 두 개까지 그립니다.",
    yAxisUndrawnAcross: "{{entry}} 축은 그리지 않았습니다. 이 차트는 값 축을 아래쪽과 위쪽에 하나씩, 최대 두 개까지 그립니다.",
    undrawnFieldRight: "차트가 {{series}} 및 {{categories}} 항목을 모두 선언하지 않으면 해당 필드 {{field}} 값은 오른쪽 축 {{axis}} 기준으로 그려집니다.",
    undrawnFieldTop: "차트가 {{series}} 및 {{categories}} 항목을 모두 선언하지 않으면 해당 필드 {{field}} 값은 위쪽 축 {{axis}} 기준으로 그려집니다.",
    noCategoryField: "이 차트는 범주 축을 그릴 수 없습니다. {{field}} 필드가 있는 행이 없습니다.",
    noSeriesDeclared: "이 차트는 계열을 그릴 수 없습니다. {{axis}} 축을 기준으로 그릴 계열이 선언되지 않았습니다.",
    noSeriesReached: "이 차트는 계열을 그릴 수 없습니다. {{axis}} 축에 해당하는 측정값이나 그룹이 없습니다.",
    noSeriesField: "이 차트는 계열을 그릴 수 없습니다. {{fields}} 필드가 있는 행이 없습니다.",
    noScaleOneRow: "이 차트에는 그릴 눈금이 없습니다. 유일한 행의 {{fields}} 항목에 숫자 값이 없습니다.",
    noScaleRows: "이 차트에는 그릴 눈금이 없습니다. {{total}}개 행 모두 {{fields}} 항목에 숫자 값이 없습니다.",
    or: "또는",
    nothingToSize: "이 차트에는 크기로 나타낼 데이터가 없습니다. {{fields}} 값이 0보다 큰 행이 없습니다.",
    unsizedRows: "{{total}}개 행 중 {{count}}개 행은 {{field}} 값이 0보다 크지 않습니다. 이 차트는 값으로 크기를 정하므로 해당 행은 비율에 맞게 그려지지 않았습니다.",
    unsizedRows_one: "{{total}}개 행 중 {{count}}개 행은 {{field}} 값이 0보다 크지 않습니다. 이 차트는 값으로 크기를 정하므로 해당 행은 비율에 맞게 그려지지 않았습니다.",
    unsizedRows_other: "{{total}}개 행 중 {{count}}개 행은 {{field}} 값이 0보다 크지 않습니다. 이 차트는 값으로 크기를 정하므로 해당 행은 비율에 맞게 그려지지 않았습니다.",
    nothingToFlow: "이 차트에는 그릴 흐름이 없습니다. {{fields}} 값이 0보다 큰 행이 없습니다.",
    onePieSeries: "원형 차트는 계열 하나를 그리는데 이 차트에는 {{total}}개가 있습니다: {{series}}. 첫 번째만 그리면 나머지가 가려지므로 아무것도 그리지 않았습니다.",
    oneDonutSeries: "도넛 차트는 계열 하나를 그리는데 이 차트에는 {{total}}개가 있습니다: {{series}}. 첫 번째만 그리면 나머지가 가려지므로 아무것도 그리지 않았습니다.",
    oneFunnelSeries: "퍼널 차트는 계열 하나를 그리는데 이 차트에는 {{total}}개가 있습니다: {{series}}. 첫 번째만 그리면 나머지가 가려지므로 아무것도 그리지 않았습니다.",
    nothingToPlace: "이 차트에는 배치할 점이 없습니다. {{x}} 및 {{y}} 값이 모두 숫자인 행이 없습니다.",
    unplottedPoints: "{{total}}개 행 중 {{count}}개 행은 {{x}} 또는 {{y}} 값이 숫자가 아닙니다. 이 차트는 위치로 그리므로 해당 점은 그리지 않았습니다.",
    unplottedPoints_one: "{{total}}개 행 중 {{count}}개 행은 {{x}} 또는 {{y}} 값이 숫자가 아닙니다. 이 차트는 위치로 그리므로 해당 점은 그리지 않았습니다.",
    unplottedPoints_other: "{{total}}개 행 중 {{count}}개 행은 {{x}} 또는 {{y}} 값이 숫자가 아닙니다. 이 차트는 위치로 그리므로 해당 점은 그리지 않았습니다.",
  },
};

export default ko;
