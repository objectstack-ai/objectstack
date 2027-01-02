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
  attachmentVersions: {
    nowVersion: '{{name}}，现在是版本 {{version}}',
    changeFile: '换一个文件',
    note: '改了什么',
    noteOptional: '（可不填）',
    uploadHint: '上传后成为版本 {{next}}，原来的版本 {{version}} 会保留，随时可以恢复。',
    current: '当前',
    noNote: '没有说明',
    version: '版本',
    uploader: '上传人',
    time: '时间',
    size: '大小',
    download: '下载版本 {{version}}',
    restore: '恢复',
    restoreLabel: '恢复版本 {{version}}',
    restoreTitle: '恢复版本 {{version}}？',
    restoreConfirm: '版本 {{version}} 的内容会成为新的版本 {{next}}，打开附件时看到的就是它。版本 {{current}} 仍然留在历史里。',
    restoredNote: '恢复自版本 {{version}}',
    limit: '最多保留 100 个版本，超出后从最早的开始清理。',
    loadFailed: '无法加载版本历史。',
    moved: '有人先更新了这个附件，所以没有恢复。列表已显示最新的版本。',
    changedBy: '你上传的时候，{{name}} 添加了版本 {{version}}（{{time}}）。你的文件已经传好，但还没有生效。',
    changedAt: '你上传的时候，附件有了新的版本 {{version}}（{{time}}）。你的文件已经传好，但还没有生效。',
    view: '先看版本 {{version}}',
    uploadAs: '作为版本 {{version}} 上传',
    notLatest: '你在看版本 {{version}}，不是最新版本。',
    viewLatest: '查看最新版本',
    keepBoth: '两个都保留',
    keepBothHint: '另存为一个新附件',
    asVersion: '作为新版本',
    asVersionHint: '成为版本 {{version}}，旧版本保留',
    sameName: '有 {{count}} 个文件和已有附件同名',
    sameName_one: '有 {{count}} 个文件和已有附件同名',
    sameName_other: '有 {{count}} 个文件和已有附件同名',
  },
  recordReadBasis: {
    approvalStep: '这条记录只在等你审批期间对你开放，你可以查看并作出决定。',
  },
  navUnknownName: {
    reason: '此菜单项打不开：设置里用了不存在的名字“{{name}}”，请联系管理员修正。',
  },
  delegationSaveQuestion: {
    title: '不设结束时间，直接保存？',
    now: '从现在起，直接指派给{{delegator}}的新审批都会转给{{delegate}}，直到你结束这条委派。',
    from: '从 {{start}} 起，直接指派给{{delegator}}的新审批都会转给{{delegate}}，直到你结束这条委派。',
    nowUnnamed: '从现在起，直接指派给你的新审批都会转给你选的人，直到你结束这条委派。',
    fromUnnamed: '从 {{start}} 起，直接指派给你的新审批都会转给你选的人，直到你结束这条委派。',
    several: '这些委派将没有结束时间。直接指派给你的新审批会转给你选的人，直到你结束这些委派。',
    save: '不设结束时间，直接保存',
    setEnd: '设置结束时间',
  },
};

export default zh;
