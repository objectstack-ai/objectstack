/**
 * 日本語 (ja) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ja.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ja = { … }` and `export default ja`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ja = {
  grid: {
    range: {
      stateTitle: '{{count}} 件のレコードの{{fields}}を変更しますか？',
      stateTitle_one: '{{count}} 件のレコードの{{fields}}を変更しますか？',
      stateTitle_other: '{{count}} 件のレコードの{{fields}}を変更しますか？',
      stateTo: '{{fields}}を{{to}}に変更します。保存すると関連する自動処理が動くことがあります。キャンセルすると、何も変更されません。',
      stateEach: '{{fields}}を貼り付けた値に変更します。保存すると関連する自動処理が動くことがあります。キャンセルすると、何も変更されません。',
      changed: '{{count}} 件のレコードを変更しました',
      changed_one: '{{count}} 件のレコードを変更しました',
      changed_other: '{{count}} 件のレコードを変更しました',
      changedSome: '{{count}} 件のレコードを変更しました。{{left}} 個のセルは変更していません',
      nothing: '何も変更していません',
      reasonCells: '{{reason}}（{{count}} 個のセル）',
      reasonRecords: '{{reason}}（{{count}} 件のレコード）',
      moreReasons: 'ほかの理由は印の付いたセルで確認できます',
      readOnlyColumns: '読み取り専用のため変更していない列：{{fields}}',
      outside: '一覧に収まらない内容は貼り付けていません（{{rows}} 行、{{columns}} 列）',
      view: '表示',
      changedMeanwhile: 'このレコードは直前にほかの人が変更したため、上書きしていません。',
      notKnown: 'このレコードの保存結果が返ってきませんでした。一覧を再読み込みして確認してください。',
      keptByServer: '元の値のままになりました。',
      needsFields: '先に{{fields}}を入力してください。',
      referenceText: 'ここには一覧からコピーしたセルだけを貼り付けられます。名前だけでは複数のレコードに当てはまることがあります。',
      takesNumber: 'この列には数値を入力します（例：2300.50）。',
      takesPercent: 'この列にはパーセントを入力します（例：25%）。',
      takesDate: 'この列には年から始まる日付を入力します（例：2027-01-07）。',
      takesDateTime: 'この列には年から始まる日付と時刻を入力します（例：2027-01-07 09:30）。',
      takesTime: 'この列には時刻を入力します（例：09:30）。',
      takesChoice: 'この列にその名前の選択肢はありません。',
      takesYesNo: 'この列には「はい」か「いいえ」を入力します。',
      undoneSome: '{{count}} 件のレコードを元に戻しました。{{left}} 件は戻していません',
      selectedMissing: "選択した {{total}} 件のレコードのうち {{count}} 件は、すでに存在しないか、アクセスする権限がありません。",
      selectedMissing_one: "選択した {{total}} 件のレコードのうち {{count}} 件は、すでに存在しないか、アクセスする権限がありません。",
      selectedMissing_other: "選択した {{total}} 件のレコードのうち {{count}} 件は、すでに存在しないか、アクセスする権限がありません。",
      resultWaiting: ' · 待機中 {{count}}',
      waitingRecords: 'これらのレコードのフローはまだ完了していません。現在待機中で、待機が終わると続行します:',
    },
  },
};

export default ja;
