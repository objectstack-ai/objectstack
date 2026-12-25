/**
 * 日本語 (ja) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ja.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const ja = { … }` and `export default ja`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ja = {
  chartNotes: {
    noType: "このチャートにはチャートの種類が指定されていないため、何も描画していません。",
    unknownType: "チャートの種類「{{type}}」は仕様にない種類のため、何も描画していません。",
    tabularType: "チャートの種類「{{type}}」は表形式です。data-table / pivot コンポーネントで表示してください。チャートブロックが描画するのは系列チャートです。",
    xAxisAcross: "{{key}} は {{position}} ですが、このチャートの x 軸は横方向のため、上か下にしか置けません。下に描画しています。",
    xAxisDown: "{{key}} は {{position}} ですが、このチャートのカテゴリは縦に並ぶため、x 軸は左か右にしか置けません。左に描画しています。",
    yAxisUpLeft: "{{key}} は {{position}} ですが、このチャートの数値軸は縦方向のため、左か右にしか置けません。左に描画しています。",
    yAxisUpRight: "{{key}} は {{position}} ですが、このチャートの数値軸は縦方向のため、左か右にしか置けません。右に描画しています。",
    yAxisAcrossBottom: "{{key}} は {{position}} ですが、このチャートの数値軸は横方向のため、下か上にしか置けません。下に描画しています。",
    yAxisAcrossTop: "{{key}} は {{position}} ですが、このチャートの数値軸は横方向のため、下か上にしか置けません。上に描画しています。",
    yAxisTakenLeft: "{{key}} は {{position}} ですが、{{first}} がすでに右にあるため、この軸は左に描画しています。",
    yAxisTakenRight: "{{key}} は {{position}} ですが、{{first}} がすでに左にあるため、この軸は右に描画しています。",
    yAxisTakenBottom: "{{key}} は {{position}} ですが、{{first}} がすでに上にあるため、この軸は下に描画しています。",
    yAxisTakenTop: "{{key}} は {{position}} ですが、{{first}} がすでに下にあるため、この軸は上に描画しています。",
    yAxisUndrawnOne: "{{entry}} は描画していません。このチャートが描画する数値軸は {{axis}} の 1 本だけです。",
    yAxisUndrawnUp: "{{entry}} は描画していません。このチャートが描画する数値軸は左右 1 本ずつ、最大 2 本です。",
    yAxisUndrawnAcross: "{{entry}} は描画していません。このチャートが描画する数値軸は上下 1 本ずつ、最大 2 本です。",
    undrawnFieldRight: "チャートが {{series}} も {{categories}} も宣言していない場合、そのフィールド {{field}} は右の軸 {{axis}} に合わせて描画されます。",
    undrawnFieldTop: "チャートが {{series}} も {{categories}} も宣言していない場合、そのフィールド {{field}} は上の軸 {{axis}} に合わせて描画されます。",
    noCategoryField: "このチャートはカテゴリ軸を描画できません。{{field}} フィールドを持つ行がありません。",
    noSeriesDeclared: "このチャートは系列を描画できません。{{axis}} 軸に対して描画する系列が宣言されていません。",
    noSeriesReached: "このチャートは系列を描画できません。{{axis}} 軸に対応する指標もグループもありません。",
    noSeriesField: "このチャートは系列を描画できません。{{fields}} フィールドを持つ行がありません。",
    noScaleOneRow: "このチャートには描画に使える目盛りがありません。唯一の行の {{fields}} に数値がありません。",
    noScaleRows: "このチャートには描画に使える目盛りがありません。{{total}} 行のどれにも {{fields}} の数値がありません。",
    or: "または",
    nothingToSize: "このチャートには大きさで表せるデータがありません。{{fields}} が 0 より大きい行がありません。",
    unsizedRows: "{{total}} 行中 {{count}} 行は {{field}} が 0 より大きくありません。このチャートは値で大きさを決めるため、これらの行は正しい比率で描画されていません。",
    unsizedRows_one: "{{total}} 行中 {{count}} 行は {{field}} が 0 より大きくありません。このチャートは値で大きさを決めるため、これらの行は正しい比率で描画されていません。",
    unsizedRows_other: "{{total}} 行中 {{count}} 行は {{field}} が 0 より大きくありません。このチャートは値で大きさを決めるため、これらの行は正しい比率で描画されていません。",
    nothingToFlow: "このチャートには描画できるフローがありません。{{fields}} が 0 より大きい行がありません。",
    onePieSeries: "円グラフが描画する系列は 1 つですが、このチャートには {{total}} 個あります：{{series}}。最初の 1 つだけを描画すると残りが隠れるため、どれも描画していません。",
    oneDonutSeries: "ドーナツグラフが描画する系列は 1 つですが、このチャートには {{total}} 個あります：{{series}}。最初の 1 つだけを描画すると残りが隠れるため、どれも描画していません。",
    oneFunnelSeries: "ファネルが描画する系列は 1 つですが、このチャートには {{total}} 個あります：{{series}}。最初の 1 つだけを描画すると残りが隠れるため、どれも描画していません。",
    nothingToPlace: "このチャートには配置できる点がありません。{{x}} と {{y}} の両方に数値がある行がありません。",
    unplottedPoints: "{{total}} 行中 {{count}} 行は {{x}} と {{y}} の両方に数値がそろっていません。このチャートは位置で描画するため、これらの点は描画していません。",
    unplottedPoints_one: "{{total}} 行中 {{count}} 行は {{x}} と {{y}} の両方に数値がそろっていません。このチャートは位置で描画するため、これらの点は描画していません。",
    unplottedPoints_other: "{{total}} 行中 {{count}} 行は {{x}} と {{y}} の両方に数値がそろっていません。このチャートは位置で描画するため、これらの点は描画していません。",
  },
};

export default ja;
