import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Arabic (`ar`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const ar: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
      label: 'شركة',
      pluralLabel: 'الشركات',
      description: 'شركة تتعامل معها المؤسسة.',
      fields: {
        name: { label: 'اسم الشركة' },
        type: {
          label: 'النوع',
          options: { prospect: 'عميل محتمل', customer: 'عميل', partner: 'شريك', supplier: 'مورّد', other: 'أخرى' },
        },
        industry: {
          label: 'القطاع',
          options: {
            technology: 'التقنية',
            manufacturing: 'التصنيع',
            retail: 'التجزئة',
            finance: 'المالية',
            healthcare: 'الرعاية الصحية',
            education: 'التعليم',
            other: 'أخرى',
          },
        },
        website: { label: 'الموقع الإلكتروني' },
        phone: { label: 'الهاتف' },
        address: { label: 'العنوان' },
        description: { label: 'الوصف' },
        owner_id: { label: 'المالك' },
      },
      _views: {
        all: { label: 'جميع الشركات' },
        by_type: { label: 'الشركات حسب النوع' },
      },
      _sections: {
        basic: { label: 'المعلومات الأساسية' },
        contact_info: { label: 'معلومات الاتصال' },
        more: { label: 'المزيد' },
      },
    },
    blank_contact: {
      label: 'جهة اتصال',
      pluralLabel: 'جهات الاتصال',
      description: 'شخص في شركة تتعامل معها المؤسسة.',
      fields: {
        name: { label: 'الاسم' },
        company: { label: 'الشركة' },
        title: { label: 'المسمى الوظيفي' },
        influence: {
          label: 'التأثير',
          options: { decision_maker: 'صاحب القرار', influencer: 'مؤثر', user: 'مستخدم', other: 'أخرى' },
        },
        email: { label: 'البريد الإلكتروني' },
        phone: { label: 'الهاتف' },
        notes: { label: 'ملاحظات' },
        owner_id: { label: 'المالك' },
      },
      _views: {
        all: { label: 'جميع جهات الاتصال' },
        by_influence: { label: 'جهات الاتصال حسب التأثير' },
      },
      _sections: {
        basic: { label: 'المعلومات الأساسية' },
        contact_info: { label: 'معلومات الاتصال' },
        more: { label: 'المزيد' },
      },
    },
    blank_article: {
      label: 'مقالة',
      pluralLabel: 'المقالات',
      description: 'مقالة مساعدة: دليل إرشادي أو سؤال شائع أو صفحة مرجعية.',
      fields: {
        title: { label: 'العنوان' },
        body: { label: 'النص' },
        category: {
          label: 'الفئة',
          options: { how_to: 'دليل إرشادي', faq: 'الأسئلة الشائعة', reference: 'مرجع' },
        },
        status: {
          label: 'الحالة',
          options: { draft: 'مسودة', published: 'منشور' },
        },
        owner_id: { label: 'المالك' },
      },
      _views: {
        all: { label: 'جميع المقالات' },
      },
      _sections: {
        basic: { label: 'المقالة' },
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: 'البداية',
      description: 'الشركات وجهات الاتصال ومقالات المساعدة، مع مهام المنصة وملاحظاتها في القائمة.',
    },
  },
  permissions: {
    blank_member: {
      label: 'أعضاء تطبيق البداية',
      description: 'يعرض الشركات وجهات الاتصال ومقالات المساعدة وينشئها ويعدّلها.',
    },
    blank_staff: {
      label: 'موظفو تطبيق البداية',
      description: 'يعرض الشركات وجهات الاتصال ومقالات المساعدة ويصدّرها.',
    },
  },
};
