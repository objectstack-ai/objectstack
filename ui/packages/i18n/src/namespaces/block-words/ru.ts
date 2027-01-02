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
  attachmentVersions: {
    nowVersion: "{{name}}, сейчас версия {{version}}",
    changeFile: "Выбрать другой файл",
    note: "Что изменилось",
    noteOptional: "(необязательно)",
    uploadHint: "Файл станет версией {{next}}. Версия {{version}} сохранится, и её можно восстановить в любой момент.",
    current: "Текущая",
    noNote: "Нет описания",
    version: "Версия",
    uploader: "Кто загрузил",
    time: "Время",
    size: "Размер",
    download: "Скачать версию {{version}}",
    restore: "Восстановить",
    restoreLabel: "Восстановить версию {{version}}",
    restoreTitle: "Восстановить версию {{version}}?",
    restoreConfirm: "Содержимое версии {{version}} станет новой версией {{next}}: именно она будет открываться во вложении. Версия {{current}} останется в истории.",
    restoredNote: "Восстановлено из версии {{version}}",
    limit: "Хранится до 100 версий. При превышении сначала удаляются самые старые.",
    loadFailed: "Не удалось загрузить историю версий.",
    moved: "Кто-то обновил это вложение раньше, поэтому ничего не восстановлено. В списке показаны последние версии.",
    changedBy: "Пока вы загружали файл, появилась версия {{version}}, автор: {{name}} ({{time}}). Ваш файл загружен, но ещё не используется.",
    changedAt: "Пока вы загружали файл, появилась версия {{version}} ({{time}}). Ваш файл загружен, но ещё не используется.",
    view: "Посмотреть версию {{version}}",
    uploadAs: "Загрузить как версию {{version}}",
    notLatest: "Вы смотрите версию {{version}}, это не последняя версия.",
    viewLatest: "Открыть последнюю",
    keepBoth: "Оставить оба",
    keepBothHint: "Сохранится как отдельное вложение",
    asVersion: "Загрузить как новую версию",
    asVersionHint: "Станет версией {{version}}; старая сохранится",
    sameName: "Файлов с именами существующих вложений: {{count}}",
    sameName_one: "{{count}} файл назван так же, как существующее вложение",
    sameName_few: "{{count}} файла названы так же, как существующие вложения",
    sameName_many: "{{count}} файлов названы так же, как существующие вложения",
    sameName_other: "{{count}} файла названы так же, как существующие вложения",
  },
  recordReadBasis: {
    approvalStep: "Эта запись открыта вам только на время ожидания вашего согласования. Вы можете прочитать её и принять решение.",
  },
  navUnknownName: {
    reason: "Этот пункт меню нельзя открыть: в его настройках используется имя «{{name}}», которого не существует. Попросите администратора исправить это.",
  },
  delegationSaveQuestion: {
    title: "Сохранить без даты окончания?",
    now: "С этого момента каждое новое согласование, назначенное лично пользователю {{delegator}}, переходит к пользователю {{delegate}}, пока вы не завершите это делегирование.",
    from: "Начиная с {{start}} каждое новое согласование, назначенное лично пользователю {{delegator}}, переходит к пользователю {{delegate}}, пока вы не завершите это делегирование.",
    nowUnnamed: "С этого момента каждое новое согласование, назначенное лично вам, переходит к выбранному вами заместителю, пока вы не завершите это делегирование.",
    fromUnnamed: "Начиная с {{start}} каждое новое согласование, назначенное лично вам, переходит к выбранному вами заместителю, пока вы не завершите это делегирование.",
    save: "Сохранить без даты окончания",
    setEnd: "Указать дату окончания",
  },
};

export default ru;
