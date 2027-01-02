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
  attachmentVersions: {
    nowVersion: "{{name}}（現在はバージョン {{version}}）",
    changeFile: "別のファイルを選択",
    note: "変更内容",
    noteOptional: "（任意）",
    uploadHint: "アップロードするとバージョン {{next}} になります。バージョン {{version}} は保存され、いつでも復元できます。",
    current: "現在",
    noNote: "メモなし",
    version: "バージョン",
    uploader: "アップロードした人",
    time: "日時",
    size: "サイズ",
    download: "バージョン {{version}} をダウンロード",
    restore: "復元",
    restoreLabel: "バージョン {{version}} を復元",
    restoreTitle: "バージョン {{version}} を復元しますか？",
    restoreConfirm: "バージョン {{version}} の内容が新しいバージョン {{next}} になり、添付ファイルを開くとこの内容が表示されます。バージョン {{current}} は履歴に残ります。",
    restoredNote: "バージョン {{version}} から復元",
    limit: "最大 100 個のバージョンを保存します。超えた場合は古いものから削除されます。",
    loadFailed: "バージョン履歴を読み込めませんでした。",
    moved: "ほかの人が先にこの添付ファイルを更新したため、復元しませんでした。一覧には最新のバージョンが表示されています。",
    changedBy: "アップロード中に {{name}} さんがバージョン {{version}} を追加しました（{{time}}）。あなたのファイルはアップロード済みですが、まだ反映されていません。",
    changedAt: "アップロード中にバージョン {{version}} が追加されました（{{time}}）。あなたのファイルはアップロード済みですが、まだ反映されていません。",
    view: "バージョン {{version}} を見る",
    uploadAs: "バージョン {{version}} としてアップロード",
    notLatest: "表示中のバージョン {{version}} は最新ではありません。",
    viewLatest: "最新を表示",
    keepBoth: "両方を残す",
    keepBothHint: "別の添付ファイルとして保存",
    asVersion: "新しいバージョンにする",
    asVersionHint: "バージョン {{version}} になり、古いバージョンも残ります",
    sameName: "{{count}} 件のファイルが既存の添付ファイルと同じ名前です",
    sameName_one: "{{count}} 件のファイルが既存の添付ファイルと同じ名前です",
    sameName_other: "{{count}} 件のファイルが既存の添付ファイルと同じ名前です",
  },
  recordReadBasis: {
    approvalStep: "このレコードは、あなたの承認を待っている間だけ表示できます。内容の確認と承認の判断ができます。",
  },
  navUnknownName: {
    reason: "このメニュー項目は開けません。設定に存在しない名前「{{name}}」が使われています。管理者に修正を依頼してください。",
  },
  delegationSaveQuestion: {
    title: "終了日時を設定せずに保存しますか？",
    now: "今後、{{delegator}} さん個人に割り当てられる新しい承認は、この委任を終了するまで、すべて {{delegate}} さんに回されます。",
    from: "{{start}} 以降、{{delegator}} さん個人に割り当てられる新しい承認は、この委任を終了するまで、すべて {{delegate}} さんに回されます。",
    nowUnnamed: "今後、あなた個人に割り当てられる新しい承認は、この委任を終了するまで、すべて選択した代理人に回されます。",
    fromUnnamed: "{{start}} 以降、あなた個人に割り当てられる新しい承認は、この委任を終了するまで、すべて選択した代理人に回されます。",
    several: "これらの委任には終了日時がなくなります。あなた個人に割り当てられる新しい承認は、委任を終了するまで、選択した代理人に回されます。",
    save: "終了日時なしで保存",
    setEnd: "終了日時を設定",
  },
};

export default ja;
