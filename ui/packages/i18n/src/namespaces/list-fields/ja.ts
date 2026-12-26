/**
 * 日本語 (ja) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ja.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ja = { … }` and `export default ja`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ja = {
  list: {
    newField: {
      entry: '項目を新規作成',
      forEveryone: '全員に適用',
      mark: '未保存',
      separator: '、',
      result: '新しい項目：{{fields}}',
      unsaved: '未保存：新しい項目「{{fields}}」。保存すると全員に表示されます。',
      unsavedOwn: '列は自分のビュー「{{view}}」に追加されます。',
      saved: '保存しました。全員が項目「{{fields}}」を使えます。',
      savedOffRecordPage: '保存しました。全員が項目「{{fields}}」を使えます。レコードページは個別に設計されているため、別途追加してください。',
      takenSince: 'このオブジェクトには「{{name}}」という名前の項目がすでに追加されています。上書きしていません。',
      ownViewGone: '自分のビュー「{{view}}」はもう存在しないため、列は追加されませんでした。',
      name: '名前',
      description: '説明（任意）',
      descriptionPlaceholder: 'この項目に入力する内容',
      type: '種類',
      options: '選択肢',
      optionName: '選択肢の名前',
      optionColor: '「{{name}}」の色',
      addOption: '選択肢を追加',
      removeOption: '「{{name}}」を削除',
      moveOption: '「{{name}}」を並べ替え',
      add: '追加',
      needsName: '名前を入力してください。',
      needsOption: '選択肢を 1 つ以上追加してください。',
      optionTwice: '「{{name}}」という選択肢が 2 つあります。',
      exists: 'このリストには「{{name}}」という項目がすでに表示されています。別の名前にしてください。',
      existsHidden: '「{{name}}」という項目はすでにありますが、このリストには表示されていません。',
      show: 'このリストに表示',
      systemName: 'システム名',
      systemNameHint: '半角の小文字、数字、アンダースコアだけを使えます。後から変更できません。',
      systemNameTaken: 'このシステム名は別の項目で使われています。',
      moreTypes: 'ほかのレコードへの関連付けや、別の種類が必要ですか？',
      openSettings: 'オブジェクト設定で作成',
      ownView: '自分のビューを開いています。項目は全員に追加され、列は自分のビューに追加されます。',
      checking: 'このビューを変更できるか確認しています…',
      objectNotWritable: 'このオブジェクトのパッケージは変更できないため、ここで項目を作成できません。',
      objectPendingDraft: 'このオブジェクトには App Studio で未公開の変更があります。そこで公開または破棄してから、ここで項目を作成してください。',
      types: {
        text: 'テキスト',
        textarea: '長いテキスト',
        number: '数値',
        currency: '通貨',
        percent: 'パーセント',
        date: '日付',
        datetime: '日時',
        boolean: 'チェックボックス',
        select: '単一選択',
        multiselect: '複数選択',
        user: 'ユーザー',
        email: 'メール',
        phone: '電話番号',
        url: 'リンク',
      },
      colors: {
        gray: 'グレー',
        red: '赤',
        orange: 'オレンジ',
        yellow: '黄',
        green: '緑',
        blue: '青',
        indigo: '藍',
        purple: '紫',
        pink: 'ピンク',
      },
    },
  },
};

export default ja;
