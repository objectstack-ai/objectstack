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
};

export default ko;
