/**
 * 简体中文 (zh-Hans) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/zh-Hans.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const zh = { … }` and `export default zh`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const zh = {
  chatWords: {
    responding: '助手正在回复',
    receiving: '正在接收服务器的回复',
    elapsed: '{{state}} · 已用时 {{elapsed}}',
    quiet: '{{state}}（{{seconds}} 秒没有响应）· 已用时 {{elapsed}}',
    sourcesUsed: '使用了 {{count}} 个来源',
    sourcesUsed_one: '使用了 {{count}} 个来源',
    sourcesUsed_other: '使用了 {{count}} 个来源',
    parameters: '参数',
    notSentInPreview: '这里是预览，消息只会在真实页面上发送。',
    notSentInDesignMode: '设计模式下不会发送消息。',
    decision: {
      submitting: '正在提交决定…',
      approving: '正在提交“通过”…',
      rejecting: '正在提交“拒绝”…',
      executed: '已通过，操作已执行。',
      rejected: '已拒绝。',
      rejectedReason: '已拒绝：{{reason}}',
      executionFailed: '操作已通过，但执行失败。',
      approvalFailed: '“通过”提交失败：HTTP {{status}}',
      rejectionFailed: '“拒绝”提交失败：HTTP {{status}}',
      unexpectedStatus: '服务器返回了意外的状态：{{status}}。再次决定前，请先核对该事项。',
      noPendingAction: '这次调用没有等待决定的操作。',
      failed: '决定未能提交。',
    },
  },
  appPages: {
    titlePlaceholder: '我的应用',
    logoAlt: '应用标志',
    created: '应用“{{title}}”已创建',
    createFailed: '创建应用失败',
    nameTaken: '标识为“{{name}}”的应用已存在。请打开它，或换一个标识。',
    updated: '应用“{{title}}”已更新',
    updateFailed: '更新应用失败',
    draftSaved: '草稿已保存',
    notFound: '找不到应用“{{name}}”。',
    unreadable: '无法读取应用“{{name}}”，因此不能编辑。',
    unreadableReason: '无法读取应用“{{name}}”，因此不能编辑：{{reason}}',
  },
  embeddableForm: {
    requiredHint: '* 必填项',
    secureNotice: '您的信息会安全传输，并且只用于处理您的请求。',
    submitAnother: '再提交一份',
    consentLabel: '我同意隐私政策。',
    privacyPolicy: '隐私政策',
    consentRequired: '请先同意隐私政策再继续。',
    rateLimited: '请先花点时间检查您填写的内容，再提交。',
    submitFailed: '表单提交失败，请重试。',
  },
};

export default zh;
