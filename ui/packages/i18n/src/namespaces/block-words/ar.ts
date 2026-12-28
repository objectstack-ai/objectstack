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
};

export default ar;
