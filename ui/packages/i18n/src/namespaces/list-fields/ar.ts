/**
 * العربية (ar) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ar.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ar = { … }` and `export default ar`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ar = {
  list: {
    newField: {
      entry: 'حقل جديد',
      forEveryone: 'للجميع',
      mark: 'غير محفوظ',
      separator: '، ',
      result: 'حقل جديد: {{fields}}',
      unsaved: 'غير محفوظ: حقل جديد {{fields}}. سيراه الجميع بعد الحفظ.',
      unsavedOwn: 'يُضاف عموده إلى عرضك الخاص {{view}}.',
      saved: 'تم الحفظ. أصبح الحقل {{fields}} متاحًا للجميع.',
      savedOffRecordPage: 'تم الحفظ. أصبح الحقل {{fields}} متاحًا للجميع. لصفحة السجل تصميم خاص بها: أضِف الحقل إليها بشكل منفصل.',
      takenSince: 'أصبح لدى الكائن حقل باسم "{{name}}". لم تُستبدل بياناته.',
      ownViewGone: 'لم يعد عرضك «{{view}}» موجودًا، لذلك لم يُضف العمود إليه.',
      name: 'الاسم',
      description: 'الوصف (اختياري)',
      descriptionPlaceholder: 'ما الذي يُكتب في هذا الحقل',
      type: 'النوع',
      options: 'الخيارات',
      optionName: 'اسم الخيار',
      optionColor: 'لون {{name}}',
      addOption: 'إضافة خيار',
      removeOption: 'إزالة {{name}}',
      moveOption: 'تغيير ترتيب {{name}}',
      add: 'إضافة',
      needsName: 'أدخل اسمًا.',
      needsOption: 'أضف خيارًا واحدًا على الأقل.',
      optionTwice: 'يوجد خياران باسم "{{name}}".',
      exists: 'تعرض هذه القائمة حقلًا باسم "{{name}}" بالفعل. استخدم اسمًا آخر.',
      existsHidden: 'يوجد حقل باسم "{{name}}" بالفعل، لكن هذه القائمة لا تعرضه.',
      show: 'إظهاره في هذه القائمة',
      systemName: 'الاسم في النظام',
      systemNameHint: 'استخدم الأحرف a إلى z والأرقام و _ فقط. لا يمكن تغييره لاحقًا.',
      systemNameTaken: 'يستخدم حقل آخر اسم النظام هذا.',
      moreTypes: 'هل تحتاج إلى رابط بسجلات أخرى أو إلى نوع آخر؟',
      openSettings: 'أنشئه في إعدادات الكائن',
      ownView: 'عرضك الخاص مفتوح. يحصل الجميع على الحقل، ويُضاف عموده إلى عرضك.',
      checking: 'يجري التحقق من إمكانية تغيير هذا العرض…',
      objectNotWritable: 'لا يمكن تغيير حزمة هذا الكائن، لذلك لا يمكن إنشاء حقل هنا.',
      objectPendingDraft: 'لدى هذا الكائن تغييرات غير منشورة في App Studio. انشرها أو تجاهلها هناك، ثم أنشئ الحقل هنا.',
      types: {
        text: 'نص',
        textarea: 'نص طويل',
        number: 'رقم',
        currency: 'عملة',
        percent: 'نسبة مئوية',
        date: 'تاريخ',
        datetime: 'تاريخ ووقت',
        boolean: 'خانة اختيار',
        select: 'اختيار واحد',
        multiselect: 'اختيارات متعددة',
        user: 'شخص',
        email: 'بريد إلكتروني',
        phone: 'هاتف',
        url: 'رابط',
      },
      colors: {
        gray: 'رمادي',
        red: 'أحمر',
        orange: 'برتقالي',
        yellow: 'أصفر',
        green: 'أخضر',
        blue: 'أزرق',
        indigo: 'نيلي',
        purple: 'بنفسجي',
        pink: 'وردي',
      },
    },
  },
};

export default ar;
