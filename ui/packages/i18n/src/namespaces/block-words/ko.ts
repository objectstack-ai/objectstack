/**
 * 한국어 (ko) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ko.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const ko = { … }` and `export default ko`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ko = {
  chatWords: {
    responding: '어시스턴트가 응답하는 중',
    receiving: '서버에서 수신 중',
    elapsed: '{{state}} · {{elapsed}} 경과',
    quiet: '{{state}} ({{seconds}}초간 응답 없음) · {{elapsed}} 경과',
    sourcesUsed: '출처 {{count}}개 사용',
    sourcesUsed_one: '출처 {{count}}개 사용',
    sourcesUsed_other: '출처 {{count}}개 사용',
    parameters: '매개변수',
    notSentInPreview: '메시지는 실제 페이지에서만 전송되며 이 미리보기에서는 전송되지 않습니다.',
    notSentInDesignMode: '디자인 모드에서는 메시지가 전송되지 않습니다.',
    decision: {
      submitting: '결정 제출 중…',
      approving: '승인 제출 중…',
      rejecting: '거부 제출 중…',
      executed: '승인되어 작업이 실행되었습니다.',
      rejected: '거부되었습니다.',
      rejectedReason: '거부되었습니다: {{reason}}',
      executionFailed: '작업이 승인되었지만 실행하지 못했습니다.',
      approvalFailed: '승인하지 못했습니다: HTTP {{status}}',
      rejectionFailed: '거부하지 못했습니다: HTTP {{status}}',
      unexpectedStatus: '서버가 예상하지 못한 상태를 반환했습니다: {{status}}. 다시 결정하기 전에 항목을 확인하세요.',
      noPendingAction: '이 호출에는 결정을 기다리는 작업이 없습니다.',
      failed: '결정을 제출하지 못했습니다.',
    },
  },
  appPages: {
    titlePlaceholder: '내 애플리케이션',
    logoAlt: '앱 로고',
    created: '"{{title}}" 애플리케이션을 만들었습니다',
    createFailed: '애플리케이션을 만들지 못했습니다',
    nameTaken: '식별자가 “{{name}}”인 애플리케이션이 이미 있습니다. 해당 애플리케이션을 열거나 다른 식별자를 선택하세요.',
    updated: '"{{title}}" 애플리케이션을 업데이트했습니다',
    updateFailed: '애플리케이션을 업데이트하지 못했습니다',
    draftSaved: '초안이 저장되었습니다',
    notFound: '"{{name}}" 애플리케이션을 찾을 수 없습니다.',
    unreadable: '편집할 "{{name}}" 애플리케이션을 읽지 못했습니다.',
    unreadableReason: '편집할 "{{name}}" 애플리케이션을 읽지 못했습니다: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* 필수 항목',
    secureNotice: '입력하신 정보는 안전하게 전송되며 요청에 응답하는 데에만 사용됩니다.',
    submitAnother: '다른 응답 제출',
    consentLabel: '개인정보 처리방침에 동의합니다.',
    privacyPolicy: '개인정보 처리방침',
    consentRequired: '계속하려면 개인정보 처리방침에 동의해 주세요.',
    rateLimited: '제출하기 전에 답변을 잠시 검토해 주세요.',
    submitFailed: '양식을 제출하지 못했습니다. 다시 시도해 주세요.',
  },
  attachmentVersions: {
    nowVersion: "{{name}}, 현재 버전 {{version}}",
    changeFile: "다른 파일 선택",
    note: "변경 내용",
    noteOptional: "(선택 사항)",
    uploadHint: "업로드하면 버전 {{next}}이(가) 됩니다. 버전 {{version}}은(는) 보관되며 언제든지 복원할 수 있습니다.",
    current: "현재",
    noNote: "설명 없음",
    version: "버전",
    uploader: "업로드한 사람",
    time: "시간",
    size: "크기",
    download: "버전 {{version}} 다운로드",
    restore: "복원",
    restoreLabel: "버전 {{version}} 복원",
    restoreTitle: "버전 {{version}}을(를) 복원하시겠습니까?",
    restoreConfirm: "버전 {{version}}의 내용이 새 버전 {{next}}이(가) 되고, 첨부파일을 열면 이 내용이 표시됩니다. 버전 {{current}}은(는) 기록에 남습니다.",
    restoredNote: "버전 {{version}}에서 복원됨",
    limit: "버전은 최대 100개까지 보관되며, 초과하면 오래된 것부터 삭제됩니다.",
    loadFailed: "버전 기록을 불러올 수 없습니다.",
    moved: "다른 사람이 먼저 이 첨부파일을 업데이트하여 복원하지 않았습니다. 목록에 최신 버전이 표시됩니다.",
    changedBy: "업로드하는 동안 {{name}}님이 버전 {{version}}을(를) 추가했습니다({{time}}). 내 파일은 업로드되었지만 아직 적용되지 않았습니다.",
    changedAt: "업로드하는 동안 버전 {{version}}이(가) 추가되었습니다({{time}}). 내 파일은 업로드되었지만 아직 적용되지 않았습니다.",
    view: "버전 {{version}} 보기",
    uploadAs: "버전 {{version}}(으)로 업로드",
    notLatest: "지금 보고 있는 버전 {{version}}은(는) 최신 버전이 아닙니다.",
    viewLatest: "최신 버전 보기",
    keepBoth: "둘 다 유지",
    keepBothHint: "별도의 첨부파일로 저장",
    asVersion: "새 버전으로 업로드",
    asVersionHint: "버전 {{version}}이(가) 되고 이전 버전은 보관됩니다",
    sameName: "파일 {{count}}개의 이름이 기존 첨부파일과 같습니다",
    sameName_one: "파일 {{count}}개의 이름이 기존 첨부파일과 같습니다",
    sameName_other: "파일 {{count}}개의 이름이 기존 첨부파일과 같습니다",
  },
  recordReadBasis: {
    approvalStep: "이 레코드는 귀하의 승인을 기다리는 동안에만 열려 있습니다. 내용을 확인하고 결정할 수 있습니다.",
  },
  navUnknownName: {
    reason: "이 메뉴 항목을 열 수 없습니다. 설정에 존재하지 않는 이름 “{{name}}”이(가) 사용되었습니다. 관리자에게 수정을 요청하세요.",
  },
  delegationSaveQuestion: {
    title: "종료일 없이 저장하시겠습니까?",
    now: "지금부터 {{delegator}} 님 개인에게 지정되는 새 승인은 이 위임을 종료할 때까지 모두 {{delegate}} 님에게 전달됩니다.",
    from: "{{start}}부터 {{delegator}} 님 개인에게 지정되는 새 승인은 이 위임을 종료할 때까지 모두 {{delegate}} 님에게 전달됩니다.",
    nowUnnamed: "지금부터 귀하 개인에게 지정되는 새 승인은 이 위임을 종료할 때까지 모두 선택한 대리인에게 전달됩니다.",
    fromUnnamed: "{{start}}부터 귀하 개인에게 지정되는 새 승인은 이 위임을 종료할 때까지 모두 선택한 대리인에게 전달됩니다.",
    several: "이 위임들에는 종료일이 없게 됩니다. 귀하 개인에게 지정되는 새 승인은 위임을 종료할 때까지 선택한 대리인에게 전달됩니다.",
    save: "종료일 없이 저장",
    setEnd: "종료일 설정",
  },
};

export default ko;
