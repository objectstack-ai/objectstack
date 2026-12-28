/**
 * Русский (ru) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ru.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const ru = { … }` and `export default ru`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ru = {
  chatWords: {
    responding: 'Помощник отвечает',
    receiving: 'Получение данных с сервера',
    elapsed: '{{state}} · прошло {{elapsed}}',
    quiet: '{{state}} ({{seconds}} с без ответа) · прошло {{elapsed}}',
    sourcesUsed: 'Использовано {{count}} источника',
    sourcesUsed_one: 'Использован {{count}} источник',
    sourcesUsed_few: 'Использовано {{count}} источника',
    sourcesUsed_many: 'Использовано {{count}} источников',
    sourcesUsed_other: 'Использовано {{count}} источника',
    parameters: 'Параметры',
    notSentInPreview: 'Сообщения отправляются только на реальной странице, а не в этом предпросмотре.',
    notSentInDesignMode: 'В режиме дизайна сообщения не отправляются.',
    decision: {
      submitting: 'Отправка решения…',
      approving: 'Отправка согласования…',
      rejecting: 'Отправка отклонения…',
      executed: 'Согласовано, действие выполнено.',
      rejected: 'Отклонено.',
      rejectedReason: 'Отклонено: {{reason}}',
      executionFailed: 'Действие согласовано, но выполнить его не удалось.',
      approvalFailed: 'Не удалось согласовать: HTTP {{status}}',
      rejectionFailed: 'Не удалось отклонить: HTTP {{status}}',
      unexpectedStatus: 'Сервер вернул неожиданный статус: {{status}}. Проверьте действие, прежде чем принимать решение снова.',
      noPendingAction: 'Для этого вызова нет действия, ожидающего решения.',
      failed: 'Не удалось отправить решение.',
    },
  },
  appPages: {
    titlePlaceholder: 'Моё приложение',
    logoAlt: 'Логотип приложения',
    created: 'Приложение «{{title}}» создано',
    createFailed: 'Не удалось создать приложение',
    nameTaken: 'Приложение с идентификатором «{{name}}» уже существует. Откройте его или выберите другой идентификатор.',
    updated: 'Приложение «{{title}}» обновлено',
    updateFailed: 'Не удалось обновить приложение',
    draftSaved: 'Черновик сохранён',
    notFound: 'Приложение «{{name}}» не найдено.',
    unreadable: 'Не удалось прочитать приложение «{{name}}» для изменения.',
    unreadableReason: 'Не удалось прочитать приложение «{{name}}» для изменения: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* Обязательное поле',
    secureNotice: 'Ваши данные передаются по защищённому соединению и используются только для ответа на ваш запрос.',
    submitAnother: 'Отправить ещё один ответ',
    consentLabel: 'Я принимаю политику конфиденциальности.',
    privacyPolicy: 'Политика конфиденциальности',
    consentRequired: 'Чтобы продолжить, примите политику конфиденциальности.',
    rateLimited: 'Прежде чем отправлять, просмотрите свои ответы.',
    submitFailed: 'Не удалось отправить форму. Повторите попытку.',
  },
};

export default ru;
