/**
 * Русский (ru) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ru.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const ru = { … }` and `export default ru`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ru = {
  calendarSubscription: {
    button: 'Подписаться в календаре',
    warning: 'Эта ссылка — ключ: любой, у кого она есть, может читать эти события. Не пересылайте её. Ссылка показывается только сейчас. Если потеряете её, сбросьте в разделе Учётная запись → Подписки на календарь.',
    exists: 'У вас уже есть ссылка для этого представления. Сбросьте её, чтобы получить новую; старая сразу перестанет работать.',
    create: 'Получить ссылку',
    reset: 'Сбросить ссылку',
  },
};

export default ru;
