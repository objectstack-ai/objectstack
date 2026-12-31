// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Japanese (`ja`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const ja: TranslationData = {
  packages: {
    'com.example.starter': { name: '入門アプリ', description: '会社、連絡先、ヘルプ記事。メニューにはプラットフォームのタスクとメモもあります。' },
  },
  objects: {
    biz_company: {
      label: '会社',
      pluralLabel: '会社',
      description: '組織が取引している会社。',
      fields: {
        name: { label: '会社名' },
        type: {
          label: '種別',
          options: { prospect: '見込み客', customer: '顧客', partner: 'パートナー', supplier: '仕入先', other: 'その他' },
        },
        industry: {
          label: '業種',
          options: {
            technology: 'テクノロジー',
            manufacturing: '製造',
            retail: '小売',
            finance: '金融',
            healthcare: '医療',
            education: '教育',
            other: 'その他',
          },
        },
        website: { label: 'Web サイト' },
        phone: { label: '電話' },
        address: { label: '住所' },
        description: { label: '説明' },
        owner_id: { label: '所有者' },
      },
      _views: {
        all: { label: 'すべての会社' },
        by_type: { label: '種別ごとの会社' },
      },
      _sections: {
        basic: { label: '基本情報' },
        contact_info: { label: '連絡先情報' },
        more: { label: 'その他' },
      },
    },
    biz_contact: {
      label: '連絡先',
      pluralLabel: '連絡先',
      description: '組織が取引している会社の担当者。',
      fields: {
        name: { label: '氏名' },
        company: { label: '会社' },
        title: { label: '役職' },
        influence: {
          label: '影響力',
          options: { decision_maker: '意思決定者', influencer: '影響者', user: '利用者', other: 'その他' },
        },
        email: { label: 'メール' },
        phone: { label: '電話' },
        notes: { label: 'メモ' },
        owner_id: { label: '所有者' },
      },
      _views: {
        all: { label: 'すべての連絡先' },
        by_influence: { label: '影響力ごとの連絡先' },
      },
      _sections: {
        basic: { label: '基本情報' },
        contact_info: { label: '連絡先情報' },
        more: { label: 'その他' },
      },
    },
    biz_article: {
      label: '記事',
      pluralLabel: '記事',
      description: 'ヘルプ記事：操作ガイド、よくある質問、またはリファレンス。',
      fields: {
        title: { label: 'タイトル' },
        body: { label: '本文' },
        category: {
          label: 'カテゴリ',
          options: { how_to: '操作ガイド', faq: 'よくある質問', reference: 'リファレンス' },
        },
        status: {
          label: 'ステータス',
          options: { draft: '下書き', published: '公開済み' },
        },
        owner_id: { label: '所有者' },
      },
      _views: {
        all: { label: 'すべての記事' },
      },
      _sections: {
        basic: { label: '記事' },
        content: { label: '本文' },
      },
    },
  },
  apps: {
    biz_app: { label: '入門アプリ', description: '会社、連絡先、ヘルプ記事。メニューにはプラットフォームのタスクとメモもあります。' },
  },
  datasets: {
    biz_company_metrics: {
      label: '会社の指標',
      description: '会社の数（種別・業種別）',
      dimensions: {
        type: { label: '種別', description: '会社と組織の関係：見込み客、顧客、パートナー、仕入先、その他。' },
        industry: { label: '業種', description: '会社の業種：テクノロジー、製造、小売、金融、医療、教育、その他。業種が未設定の会社は「業種なし」に数えられます。' },
      },
      measures: {
        company_count: { label: '会社数', description: '種別を問わない会社の数。' },
      },
    },
    biz_contact_metrics: {
      label: '連絡先の指標',
      description: '連絡先の数（会社・影響力別）',
      dimensions: {
        company: { label: '会社', description: '連絡先が勤める会社。結果には会社名が表示されます。会社のない連絡先は「会社なし」に数えられます。' },
        influence: { label: '影響力', description: '会社の意思決定における連絡先の影響度：意思決定者、影響者、利用者、その他。' },
      },
      measures: {
        contact_count: { label: '連絡先数', description: '連絡先の数。' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: '概要',
      description: '会社と連絡先をひと目で。',
      widgets: {
        total_companies: { title: '会社', description: '種別を問わないすべての会社。' },
        customers: { title: '顧客', description: '種別が「顧客」の会社。' },
        total_contacts: { title: '連絡先', description: 'すべての連絡先。' },
        companies_by_type: { title: '種別ごとの会社', description: '種別ごとの会社の数。' },
        companies_by_industry: { title: '業種ごとの会社', description: '業種ごとの会社の分布。' },
        contacts_by_company: { title: '会社ごとの連絡先', description: '会社ごとの連絡先の数。' },
      },
    },
  },
  permissions: {
    biz_member: { label: '入門アプリのメンバー', description: '会社、連絡先、ヘルプ記事を閲覧・作成・編集します。' },
    biz_staff: { label: '入門アプリのスタッフ', description: '会社、連絡先、ヘルプ記事を閲覧・エクスポートします。' },
  },
  knowledgeSources: {
    biz_articles: { label: 'ヘルプ記事', description: '公開済みのヘルプ記事。セクションごとに 1 つの文章になります。' },
  },
};
