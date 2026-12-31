// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Traditional Chinese (`zh-Hant`).
 *
 * AI-written from the English source. Derived from the `zh-Hans` bundle. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const zhHant: TranslationData = {
  packages: {
    'com.example.starter': { name: '入門應用', description: '公司、聯絡人與知識文章，選單中附帶平台的任務和備註。' },
  },
  objects: {
    biz_company: {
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
    biz_contact: {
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
    biz_article: {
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
        content: { label: '正文' },
      },
    },
  },
  apps: {
    biz_app: { label: '入門應用', description: '公司、聯絡人與知識文章，選單中附帶平台的任務和備註。' },
  },
  datasets: {
    biz_company_metrics: {
      label: '公司統計',
      description: '公司有多少家，按類型和行業分',
      dimensions: {
        type: { label: '類型', description: '公司與本組織的關係：潛在客戶、客戶、合作夥伴、供應商或其他。' },
        industry: { label: '行業', description: '公司所在的行業：科技、製造、零售、金融、醫療、教育或其他。未填行業的公司歸入「無行業」。' },
      },
      measures: {
        company_count: { label: '公司數', description: '公司有多少家，不論類型。' },
      },
    },
    biz_contact_metrics: {
      label: '聯絡人統計',
      description: '聯絡人有多少位，按公司和影響力分',
      dimensions: {
        company: { label: '公司', description: '聯絡人所在的公司，結果顯示公司名稱。沒有公司的聯絡人歸入「無公司」。' },
        influence: { label: '影響力', description: '聯絡人在公司決策中的分量：決策人、影響者、使用者或其他。' },
      },
      measures: {
        contact_count: { label: '聯絡人數', description: '聯絡人有多少位。' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: '概覽',
      description: '公司和聯絡人一覽。',
      widgets: {
        total_companies: { title: '公司', description: '全部公司，不論類型。' },
        customers: { title: '客戶', description: '類型為「客戶」的公司。' },
        total_contacts: { title: '聯絡人', description: '全部聯絡人。' },
        companies_by_type: { title: '公司類型分布', description: '每種類型各有多少家公司。' },
        companies_by_industry: { title: '公司行業分布', description: '公司在各行業的分布。' },
        contacts_by_company: { title: '各公司聯絡人', description: '每家公司有多少位聯絡人。' },
      },
    },
  },
  permissions: {
    biz_member: { label: '入門應用成員', description: '查看、新建並編輯公司、聯絡人與知識文章。' },
    biz_staff: { label: '入門應用員工', description: '查看並匯出公司、聯絡人與知識文章。' },
  },
  knowledgeSources: {
    biz_articles: { label: '知識文章', description: '已發布的知識文章，每一節是一個段落。' },
  },
};
