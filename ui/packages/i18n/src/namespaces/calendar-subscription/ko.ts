/**
 * 한국어 (ko) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ko.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const ko = { … }` and `export default ko`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ko = {
  calendarSubscription: {
    button: '캘린더에 구독',
    warning: '이 링크는 열쇠입니다. 링크를 가진 사람은 누구나 이 일정을 볼 수 있습니다. 전달하지 마세요. 링크는 지금만 표시됩니다. 잃어버렸다면 계정 → 캘린더 구독에서 재설정하세요.',
    exists: '이 보기의 링크가 이미 있습니다. 재설정하면 새 링크를 받고, 이전 링크는 즉시 작동을 멈춥니다.',
    create: '내 링크 받기',
    reset: '링크 재설정',
  },
};

export default ko;
