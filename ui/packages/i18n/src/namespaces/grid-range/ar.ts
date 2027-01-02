/**
 * العربية (ar) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ar.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ar = { … }` and `export default ar`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ar = {
  grid: {
    range: {
      stateTitle: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTitle_one: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTitle_zero: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTitle_two: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTitle_few: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTitle_many: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTitle_other: 'تغيير {{fields}}؟ عدد السجلات: {{count}}',
      stateTo: 'يتغير {{fields}} إلى {{to}}. قد يؤدي الحفظ إلى تشغيل عمليات تلقائية مرتبطة. عند الإلغاء لا يتغير أي شيء.',
      stateEach: 'يتغير {{fields}} إلى القيم الملصقة. قد يؤدي الحفظ إلى تشغيل عمليات تلقائية مرتبطة. عند الإلغاء لا يتغير أي شيء.',
      changed: 'السجلات المتغيرة: {{count}}',
      changed_one: 'السجلات المتغيرة: {{count}}',
      changed_zero: 'السجلات المتغيرة: {{count}}',
      changed_two: 'السجلات المتغيرة: {{count}}',
      changed_few: 'السجلات المتغيرة: {{count}}',
      changed_many: 'السجلات المتغيرة: {{count}}',
      changed_other: 'السجلات المتغيرة: {{count}}',
      changedSome: 'السجلات المتغيرة: {{count}}. الخلايا التي بقيت كما هي: {{left}}.',
      nothing: 'لم يتغير أي شيء',
      reasonCells: '{{reason}} (الخلايا: {{count}})',
      reasonRecords: '{{reason}} (السجلات: {{count}})',
      moreReasons: 'بقية الأسباب موضحة على الخلايا المعلّمة.',
      readOnlyColumns: 'للقراءة فقط، بقيت كما هي: {{fields}}',
      outside: 'تم تجاهل الخلايا المنسوخة التي تتجاوز القائمة (الصفوف: {{rows}}، الأعمدة: {{columns}})',
      view: 'عرض',
      changedMeanwhile: 'غيّر شخص آخر هذا السجل للتو، لذلك لم تتم الكتابة فوقه.',
      notKnown: 'لم يصل رد بشأن هذا السجل. حدّث القائمة لمعرفة ما إذا كان قد حُفظ.',
      keptByServer: 'أبقى النظام القيمة السابقة.',
      needsFields: 'املأ {{fields}} أولاً.',
      referenceText: 'لا يمكن هنا إلا لصق خلايا منسوخة من قائمة. قد يطابق الاسم وحده عدة سجلات.',
      takesNumber: 'يقبل هذا العمود رقمًا، مثل 2300.50.',
      takesPercent: 'يقبل هذا العمود نسبة مئوية، مثل 25%.',
      takesDate: 'يقبل هذا العمود تاريخًا يبدأ بالسنة، مثل 2027-01-07.',
      takesDateTime: 'يقبل هذا العمود تاريخًا ووقتًا يبدآن بالسنة، مثل 2027-01-07 09:30.',
      takesTime: 'يقبل هذا العمود وقتًا، مثل 09:30.',
      takesChoice: 'لا يوجد في هذا العمود خيار بهذا الاسم.',
      takesYesNo: 'يقبل هذا العمود نعم أو لا.',
      undoneSome: 'السجلات التي تم التراجع عنها: {{count}}. لم يتم التراجع عن: {{left}}.',
      selectedMissing: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      selectedMissing_zero: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      selectedMissing_one: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      selectedMissing_two: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      selectedMissing_few: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      selectedMissing_many: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      selectedMissing_other: '{{count}} من السجلات المحددة ({{total}}) لم تعد موجودة، أو ليس لديك إذن للوصول إليها.',
      resultWaiting: ' · قيد الانتظار {{count}}',
      waitingRecords: 'لم ينتهِ التدفق بعد لهذه السجلات. إنه في حالة انتظار، وسيتابع عند انتهاء الانتظار:',
    },
  },
};

export default ar;
