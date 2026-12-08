import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Traditional Chinese (`zh-Hant`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const zhHant: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
      label: '公司',
      pluralLabel: '公司',
      description: '與本組織往來的公司。',
      fields: {
        name: { label: '公司名稱' },
        type: {
          label: '類型',
          options: { prospect: '潛在客戶', customer: '客戶', partner: '合作夥伴', supplier: '供應商', other: '其他' },
        },
        industry: {
          label: '行業',
          options: {
            technology: '科技',
            manufacturing: '製造',
            retail: '零售',
            finance: '金融',
            healthcare: '醫療',
            education: '教育',
            other: '其他',
          },
        },
        website: { label: '網站' },
        phone: { label: '電話' },
        address: { label: '地址' },
        description: { label: '描述' },
        owner_id: { label: '負責人' },
      },
      _views: {
        all: { label: '全部公司' },
        by_type: { label: '按類型看板' },
      },
      _sections: {
        basic: { label: '基本資訊' },
        contact_info: { label: '聯絡方式' },
        more: { label: '更多' },
      },
    },
    blank_contact: {
      label: '聯絡人',
      pluralLabel: '聯絡人',
      description: '往來公司裡的人，不是本組織的員工。',
      fields: {
        name: { label: '姓名' },
        company: { label: '所屬公司' },
        title: { label: '職位' },
        influence: {
          label: '影響力',
          options: { decision_maker: '決策人', influencer: '影響者', user: '使用者', other: '其他' },
        },
        email: { label: '電子郵件' },
        phone: { label: '電話' },
        notes: { label: '備註' },
        owner_id: { label: '負責人' },
      },
      _views: {
        all: { label: '全部聯絡人' },
        by_influence: { label: '按影響力看板' },
      },
      _sections: {
        basic: { label: '基本資訊' },
        contact_info: { label: '聯絡方式' },
        more: { label: '更多' },
      },
    },
    blank_article: {
      label: '知識文章',
      pluralLabel: '知識文章',
      description: '說明文章：操作指南、常見問題或參考資料。',
      fields: {
        title: { label: '標題' },
        body: { label: '正文' },
        category: {
          label: '分類',
          options: { how_to: '操作指南', faq: '常見問題', reference: '參考資料' },
        },
        status: {
          label: '狀態',
          options: { draft: '草稿', published: '已發布' },
        },
        owner_id: { label: '負責人' },
      },
      _views: {
        all: { label: '全部文章' },
      },
      _sections: {
        basic: { label: '文章' },
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: '入門應用',
      description: '公司、聯絡人與知識文章，選單中附帶平台的任務和備註。',
    },
  },
  permissions: {
    blank_member: {
      label: '入門範例成員',
      description: '查看、新建並編輯公司、聯絡人與知識文章。',
    },
    blank_staff: {
      label: '入門範例員工',
      description: '查看並匯出公司、聯絡人與知識文章。',
    },
  },
};
