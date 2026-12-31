// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Arabic (`ar`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const ar: TranslationData = {
  packages: {
    'com.example.starter': {
      name: 'البداية',
      description: 'الشركات وجهات الاتصال ومقالات المساعدة، مع مهام المنصة وملاحظاتها في القائمة.',
    },
  },
  objects: {
    biz_company: {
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
    biz_contact: {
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
    biz_article: {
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
        content: { label: 'النص' },
      },
    },
  },
  apps: {
    biz_app: {
      label: 'البداية',
      description: 'الشركات وجهات الاتصال ومقالات المساعدة، مع مهام المنصة وملاحظاتها في القائمة.',
    },
  },
  datasets: {
    biz_company_metrics: {
      label: 'مقاييس الشركات',
      description: 'عدد الشركات حسب النوع والقطاع',
      dimensions: {
        type: { label: 'النوع', description: 'علاقة الشركة بالمؤسسة: عميل محتمل أو عميل أو شريك أو مورّد أو أخرى.' },
        industry: {
          label: 'القطاع',
          description: 'القطاع الذي تعمل فيه الشركة: التقنية أو التصنيع أو التجزئة أو المالية أو الرعاية الصحية أو التعليم أو أخرى. تُحتسب الشركة التي لم يُحدَّد قطاعها ضمن «بلا قطاع».',
        },
      },
      measures: {
        company_count: { label: 'عدد الشركات', description: 'عدد الشركات بغض النظر عن نوعها.' },
      },
    },
    biz_contact_metrics: {
      label: 'مقاييس جهات الاتصال',
      description: 'عدد جهات الاتصال حسب الشركة والتأثير',
      dimensions: {
        company: {
          label: 'الشركة',
          description: 'الشركة التي تعمل فيها جهة الاتصال؛ وتعرض النتائج اسم الشركة. تُحتسب جهة الاتصال التي لا شركة لها ضمن «بلا شركة».',
        },
        influence: {
          label: 'التأثير',
          description: 'مدى تأثير جهة الاتصال في قرارات الشركة: صاحب القرار أو مؤثر أو مستخدم أو أخرى.',
        },
      },
      measures: {
        contact_count: { label: 'عدد جهات الاتصال', description: 'عدد جهات الاتصال.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: 'نظرة عامة',
      description: 'الشركات وجهات الاتصال في لمحة.',
      widgets: {
        total_companies: { title: 'الشركات', description: 'كل الشركات بغض النظر عن نوعها.' },
        customers: { title: 'العملاء', description: 'الشركات من نوع «عميل».' },
        total_contacts: { title: 'جهات الاتصال', description: 'كل جهات الاتصال.' },
        companies_by_type: { title: 'الشركات حسب النوع', description: 'عدد الشركات من كل نوع.' },
        companies_by_industry: { title: 'الشركات حسب القطاع', description: 'توزيع الشركات على القطاعات.' },
        contacts_by_company: { title: 'جهات الاتصال حسب الشركة', description: 'عدد جهات الاتصال في كل شركة.' },
      },
    },
  },
  permissions: {
    biz_member: { label: 'أعضاء «البداية»', description: 'يعرض الشركات وجهات الاتصال ومقالات المساعدة وينشئها ويعدّلها.' },
    biz_staff: { label: 'موظفو «البداية»', description: 'يعرض الشركات وجهات الاتصال ومقالات المساعدة ويصدّرها.' },
  },
  knowledgeSources: {
    biz_articles: { label: 'مقالات المساعدة', description: 'مقالات المساعدة المنشورة، مقطع واحد لكل قسم.' },
  },
};
