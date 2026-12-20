/**
 * 日本語 (ja) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ja.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const ja = { … }` and `export default ja`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ja = {
  calendarSubscription: {
    button: 'カレンダーに登録',
    warning: 'このリンクは鍵です。持っている人は誰でもこの予定を見られます。転送しないでください。リンクが表示されるのは今だけです。なくした場合は「アカウント → カレンダー登録」でリセットしてください。',
    exists: 'このビューのリンクはすでにあります。リセットすると新しいリンクになり、古いリンクはすぐに使えなくなります。',
    create: 'リンクを取得',
    reset: 'リンクをリセット',
  },
};

export default ja;
