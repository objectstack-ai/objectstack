/**
 * العربية (ar) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ar.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const ar = { … }` and `export default ar`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ar = {
  chatWords: {
    responding: 'المساعد يردّ الآن',
    receiving: 'جارٍ الاستلام من الخادم',
    elapsed: '{{state}} · مضى {{elapsed}}',
    quiet: '{{state}} ({{seconds}} ث دون استجابة) · مضى {{elapsed}}',
    sourcesUsed: 'استُخدم {{count}} مصدر',
    sourcesUsed_zero: 'استُخدم {{count}} مصدر',
    sourcesUsed_one: 'استُخدم مصدر واحد ({{count}})',
    sourcesUsed_two: 'استُخدم مصدران ({{count}})',
    sourcesUsed_few: 'استُخدمت {{count}} مصادر',
    sourcesUsed_many: 'استُخدم {{count}} مصدرًا',
    sourcesUsed_other: 'استُخدم {{count}} مصدر',
    parameters: 'المعلمات',
    notSentInPreview: 'لا تُرسَل الرسائل إلا في الصفحة الفعلية، وليس في هذه المعاينة.',
    notSentInDesignMode: 'لا تُرسَل الرسائل في وضع التصميم.',
    decision: {
      submitting: 'جارٍ إرسال القرار…',
      approving: 'جارٍ إرسال الموافقة…',
      rejecting: 'جارٍ إرسال الرفض…',
      executed: 'تمت الموافقة وتم تنفيذ الإجراء.',
      rejected: 'تم الرفض.',
      rejectedReason: 'تم الرفض: {{reason}}',
      executionFailed: 'تمت الموافقة على الإجراء، لكن تعذّر تنفيذه.',
      approvalFailed: 'تعذّرت الموافقة: HTTP {{status}}',
      rejectionFailed: 'تعذّر الرفض: HTTP {{status}}',
      unexpectedStatus: 'أعاد الخادم حالة غير متوقعة: {{status}}. تحقّق من العنصر قبل اتخاذ قرار مرة أخرى.',
      noPendingAction: 'لا يوجد إجراء ينتظر قرارًا لهذا الاستدعاء.',
      failed: 'تعذّر إرسال القرار.',
    },
  },
  appPages: {
    titlePlaceholder: 'تطبيقي',
    logoAlt: 'شعار التطبيق',
    created: 'تم إنشاء التطبيق «{{title}}» بنجاح',
    createFailed: 'تعذّر إنشاء التطبيق',
    nameTaken: 'يوجد تطبيق بالمعرّف «{{name}}» بالفعل. افتحه أو اختر معرّفًا آخر.',
    updated: 'تم تحديث التطبيق «{{title}}» بنجاح',
    updateFailed: 'تعذّر تحديث التطبيق',
    draftSaved: 'تم حفظ المسودة',
    notFound: 'لم يُعثر على التطبيق «{{name}}».',
    unreadable: 'تعذّرت قراءة التطبيق «{{name}}» لتحريره.',
    unreadableReason: 'تعذّرت قراءة التطبيق «{{name}}» لتحريره: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* حقل مطلوب',
    secureNotice: 'تُنقل معلوماتك بأمان وتُستخدم فقط للرد على طلبك.',
    submitAnother: 'إرسال رد آخر',
    consentLabel: 'أوافق على سياسة الخصوصية.',
    privacyPolicy: 'سياسة الخصوصية',
    consentRequired: 'يُرجى قبول سياسة الخصوصية للمتابعة.',
    rateLimited: 'يُرجى تخصيص لحظة لمراجعة إجاباتك قبل الإرسال.',
    submitFailed: 'تعذّر إرسال النموذج. يُرجى المحاولة مرة أخرى.',
  },
  attachmentVersions: {
    nowVersion: "{{name}}، الإصدار الحالي {{version}}",
    changeFile: "اختيار ملف آخر",
    note: "ما الذي تغيّر",
    noteOptional: "(اختياري)",
    uploadHint: "سيصبح هذا الإصدار {{next}}. يبقى الإصدار {{version}} محفوظًا ويمكنك استعادته في أي وقت.",
    current: "الحالي",
    noNote: "لا توجد ملاحظة",
    version: "الإصدار",
    uploader: "رفعه",
    time: "الوقت",
    size: "الحجم",
    download: "تنزيل الإصدار {{version}}",
    restore: "استعادة",
    restoreLabel: "استعادة الإصدار {{version}}",
    restoreTitle: "هل تريد استعادة الإصدار {{version}}؟",
    restoreConfirm: "يصبح محتوى الإصدار {{version}} هو الإصدار الجديد {{next}}، وهو ما يظهر عند فتح المرفق. يبقى الإصدار {{current}} في السجل.",
    restoredNote: "تمت الاستعادة من الإصدار {{version}}",
    limit: "يُحتفظ بما يصل إلى 100 إصدار، وبعد ذلك تُحذف الأقدم أولًا.",
    loadFailed: "تعذّر تحميل سجل الإصدارات.",
    moved: "حدّث شخص آخر هذا المرفق أولًا، لذلك لم تتم استعادة أي شيء. تعرض القائمة الآن أحدث الإصدارات.",
    changedBy: "أثناء الرفع، أضاف {{name}} الإصدار {{version}} ({{time}}). تم رفع ملفك لكنه غير مستخدم بعد.",
    changedAt: "أثناء الرفع، أُضيف الإصدار {{version}} ({{time}}). تم رفع ملفك لكنه غير مستخدم بعد.",
    view: "عرض الإصدار {{version}}",
    uploadAs: "الرفع بوصفه الإصدار {{version}}",
    notLatest: "أنت تعرض الإصدار {{version}}، وهو ليس الأحدث.",
    viewLatest: "عرض الأحدث",
    keepBoth: "الاحتفاظ بكليهما",
    keepBothHint: "يُحفظ كمرفق منفصل",
    asVersion: "الرفع كإصدار جديد",
    asVersionHint: "يصبح الإصدار {{version}} ويبقى القديم محفوظًا",
    sameName: "{{count}} ملف يحمل اسم مرفق موجود",
    sameName_zero: "{{count}} ملف يحمل اسم مرفق موجود",
    sameName_one: "{{count}} ملف يحمل اسم مرفق موجود",
    sameName_two: "ملفان ({{count}}) يحملان اسم مرفق موجود",
    sameName_few: "{{count}} ملفات تحمل اسم مرفق موجود",
    sameName_many: "{{count}} ملفًا يحمل اسم مرفق موجود",
    sameName_other: "{{count}} ملف يحمل اسم مرفق موجود",
  },
  recordReadBasis: {
    approvalStep: "هذا السجل مفتوح لك فقط أثناء انتظار موافقتك. يمكنك قراءته واتخاذ القرار.",
  },
  navUnknownName: {
    reason: "لا يمكن فتح عنصر القائمة هذا: تستخدم إعداداته الاسم «{{name}}» غير الموجود. اطلب من المسؤول تصحيحه.",
  },
  delegationSaveQuestion: {
    title: "هل تريد الحفظ بدون تاريخ انتهاء؟",
    now: "من الآن فصاعدًا، تُحال كل موافقة جديدة مُسندة شخصيًا إلى {{delegator}} إلى المفوَّض {{delegate}}، حتى تنهي هذا التفويض.",
    from: "بدءًا من {{start}}، تُحال كل موافقة جديدة مُسندة شخصيًا إلى {{delegator}} إلى المفوَّض {{delegate}}، حتى تنهي هذا التفويض.",
    nowUnnamed: "من الآن فصاعدًا، تُحال كل موافقة جديدة مُسندة إليك شخصيًا إلى المفوَّض الذي اخترته، حتى تنهي هذا التفويض.",
    fromUnnamed: "بدءًا من {{start}}، تُحال كل موافقة جديدة مُسندة إليك شخصيًا إلى المفوَّض الذي اخترته، حتى تنهي هذا التفويض.",
    several: "لن يكون لهذه التفويضات تاريخ انتهاء. تُحال الموافقات الجديدة المُسندة إليك شخصيًا إلى المفوَّضين الذين اخترتهم، حتى تنهي هذه التفويضات.",
    save: "الحفظ بدون تاريخ انتهاء",
    setEnd: "تحديد تاريخ انتهاء",
  },
};

export default ar;
