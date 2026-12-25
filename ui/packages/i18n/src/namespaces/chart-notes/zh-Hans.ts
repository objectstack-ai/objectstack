/**
 * 简体中文 (zh-Hans) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/zh-Hans.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const zh = { … }` and `export default zh`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const zh = {
  chartNotes: {
    noType: '此图表没有写明图表类型，因此没有绘制。',
    unknownType: '图表类型“{{type}}”不是规范里的图表类型，因此没有绘制。',
    tabularType: '图表类型“{{type}}”是表格类，请用 data-table / pivot 组件呈现；图表块只绘制系列图。',
    xAxisAcross: '{{key}} 写的是 {{position}}，但此图表的 x 轴是横向的，只能放在顶部或底部，现在画在底部。',
    xAxisDown: '{{key}} 写的是 {{position}}，但此图表的分类沿侧边纵向排列，x 轴只能放在左侧或右侧，现在画在左侧。',
    yAxisUpLeft: '{{key}} 写的是 {{position}}，但此图表的数值轴是纵向的，只能放在左侧或右侧，现在画在左侧。',
    yAxisUpRight: '{{key}} 写的是 {{position}}，但此图表的数值轴是纵向的，只能放在左侧或右侧，现在画在右侧。',
    yAxisAcrossBottom: '{{key}} 写的是 {{position}}，但此图表的数值轴是横向的，只能放在底部或顶部，现在画在底部。',
    yAxisAcrossTop: '{{key}} 写的是 {{position}}，但此图表的数值轴是横向的，只能放在底部或顶部，现在画在顶部。',
    yAxisTakenLeft: '{{key}} 写的是 {{position}}，但 {{first}} 已经占了右侧，所以这条轴画在左侧。',
    yAxisTakenRight: '{{key}} 写的是 {{position}}，但 {{first}} 已经占了左侧，所以这条轴画在右侧。',
    yAxisTakenBottom: '{{key}} 写的是 {{position}}，但 {{first}} 已经占了顶部，所以这条轴画在底部。',
    yAxisTakenTop: '{{key}} 写的是 {{position}}，但 {{first}} 已经占了底部，所以这条轴画在顶部。',
    yAxisUndrawnOne: '{{entry}} 没有绘制：此图表只绘制一条数值轴，即 {{axis}}。',
    yAxisUndrawnUp: '{{entry}} 没有绘制：此图表最多绘制两条数值轴，左右各一条。',
    yAxisUndrawnAcross: '{{entry}} 没有绘制：此图表最多绘制两条数值轴，底部和顶部各一条。',
    undrawnFieldRight: '图表既没有声明 {{series}} 也没有声明 {{categories}} 时，它的字段 {{field}} 按右侧的轴 {{axis}} 绘制。',
    undrawnFieldTop: '图表既没有声明 {{series}} 也没有声明 {{categories}} 时，它的字段 {{field}} 按顶部的轴 {{axis}} 绘制。',
    noCategoryField: '此图表无法绘制分类轴：没有任何一行带有 {{field}} 字段。',
    noSeriesDeclared: '此图表无法绘制任何系列：没有声明要按 {{axis}} 轴绘制的系列。',
    noSeriesReached: '此图表无法绘制任何系列：没有度量或分组对应到 {{axis}} 轴。',
    noSeriesField: '此图表无法绘制系列：没有任何一行带有 {{fields}} 字段。',
    noScaleOneRow: '此图表没有可用的刻度：唯一的一行在 {{fields}} 上没有数值。',
    noScaleRows: '此图表没有可用的刻度：{{total}} 行在 {{fields}} 上都没有数值。',
    or: '或',
    nothingToSize: '此图表没有可以按大小绘制的内容：没有任何一行的 {{fields}} 大于零。',
    unsizedRows: '{{total}} 行中有 {{count}} 行的 {{field}} 不大于零。此图表按数值决定大小，所以这样的行没有按比例绘制。',
    unsizedRows_one: '{{total}} 行中有 {{count}} 行的 {{field}} 不大于零。此图表按数值决定大小，所以这样的行没有按比例绘制。',
    unsizedRows_other: '{{total}} 行中有 {{count}} 行的 {{field}} 不大于零。此图表按数值决定大小，所以这样的行没有按比例绘制。',
    nothingToFlow: '此图表没有可以绘制的流向：没有任何一行的 {{fields}} 大于零。',
    onePieSeries: '饼图只绘制一个系列，而此图表有 {{total}} 个：{{series}}。只画第一个会把其余的藏起来，所以一个也没有画。',
    oneDonutSeries: '环形图只绘制一个系列，而此图表有 {{total}} 个：{{series}}。只画第一个会把其余的藏起来，所以一个也没有画。',
    oneFunnelSeries: '漏斗图只绘制一个系列，而此图表有 {{total}} 个：{{series}}。只画第一个会把其余的藏起来，所以一个也没有画。',
    nothingToPlace: '此图表没有可以定位的点：没有任何一行的 {{x}} 和 {{y}} 都是数字。',
    unplottedPoints: '{{total}} 行中有 {{count}} 行的 {{x}} 和 {{y}} 不全是数字。此图表按位置绘制，所以没有画出这样的点。',
    unplottedPoints_one: '{{total}} 行中有 {{count}} 行的 {{x}} 和 {{y}} 不全是数字。此图表按位置绘制，所以没有画出这样的点。',
    unplottedPoints_other: '{{total}} 行中有 {{count}} 行的 {{x}} 和 {{y}} 不全是数字。此图表按位置绘制，所以没有画出这样的点。',
  },
};

export default zh;
