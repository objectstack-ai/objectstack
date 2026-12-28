/**
 * 日本語 (ja) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ja.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const ja = { … }` and `export default ja`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ja = {
  chatWords: {
    responding: 'アシスタントが応答しています',
    receiving: 'サーバーから受信中',
    elapsed: '{{state}} · 経過時間 {{elapsed}}',
    quiet: '{{state}} ({{seconds}} 秒間応答なし) · 経過時間 {{elapsed}}',
    sourcesUsed: '{{count}} 件のソースを使用',
    sourcesUsed_one: '{{count}} 件のソースを使用',
    sourcesUsed_other: '{{count}} 件のソースを使用',
    parameters: 'パラメーター',
    notSentInPreview: 'メッセージは実際のページでのみ送信され、このプレビューでは送信されません。',
    notSentInDesignMode: 'デザインモードではメッセージは送信されません。',
    decision: {
      submitting: '判断を送信中…',
      approving: '承認を送信中…',
      rejecting: '却下を送信中…',
      executed: '承認され、操作が実行されました。',
      rejected: '却下しました。',
      rejectedReason: '却下しました: {{reason}}',
      executionFailed: '操作は承認されましたが、実行できませんでした。',
      approvalFailed: '承認できませんでした: HTTP {{status}}',
      rejectionFailed: '却下できませんでした: HTTP {{status}}',
      unexpectedStatus: 'サーバーから予期しない状態が返されました: {{status}}。もう一度判断する前に、対象を確認してください。',
      noPendingAction: 'この呼び出しには、判断待ちの操作がありません。',
      failed: '判断を送信できませんでした。',
    },
  },
  appPages: {
    titlePlaceholder: 'マイアプリケーション',
    logoAlt: 'アプリのロゴ',
    created: 'アプリケーション「{{title}}」を作成しました',
    createFailed: 'アプリケーションを作成できませんでした',
    nameTaken: '識別子「{{name}}」のアプリケーションは既に存在します。開くか、別の識別子を選んでください。',
    updated: 'アプリケーション「{{title}}」を更新しました',
    updateFailed: 'アプリケーションを更新できませんでした',
    draftSaved: '下書きを保存しました',
    notFound: 'アプリケーション「{{name}}」が見つかりません。',
    unreadable: 'アプリケーション「{{name}}」を編集用に読み込めませんでした。',
    unreadableReason: 'アプリケーション「{{name}}」を編集用に読み込めませんでした: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* 必須項目',
    secureNotice: '入力された情報は安全に送信され、お問い合わせへの対応にのみ使用されます。',
    submitAnother: '別の回答を送信',
    consentLabel: 'プライバシーポリシーに同意します。',
    privacyPolicy: 'プライバシーポリシー',
    consentRequired: '続けるにはプライバシーポリシーに同意してください。',
    rateLimited: '送信する前に、回答内容を確認してください。',
    submitFailed: 'フォームを送信できませんでした。もう一度お試しください。',
  },
};

export default ja;
