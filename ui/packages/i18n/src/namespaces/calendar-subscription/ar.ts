/**
 * العربية (ar) — the lazy `calendarSubscription` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ar.ts`, holding only
 * the `calendarSubscription` group, which `./index.ts` deep-merges into an
 * i18next instance when the calendar subscription dialog opens. `./index.ts` says what the namespace
 * is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const ar = { … }` and `export default ar`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ar = {
  calendarSubscription: {
    button: 'الاشتراك في التقويم',
    warning: 'هذا الرابط هو المفتاح: يستطيع أي شخص يملكه قراءة هذه الأحداث. لا تُعِد توجيهه. يظهر الرابط الآن فقط. إذا فقدته، فأعد تعيينه من الحساب ← اشتراكات التقويم.',
    exists: 'لديك رابط لهذا العرض بالفعل. أعد تعيينه للحصول على رابط جديد؛ يتوقف الرابط القديم عن العمل فورًا.',
    create: 'احصل على رابطي',
    reset: 'إعادة تعيين الرابط',
  },
};

export default ar;
