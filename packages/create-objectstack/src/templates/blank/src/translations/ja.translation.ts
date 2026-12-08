import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Japanese (`ja`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const ja: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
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
    blank_contact: {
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
    blank_article: {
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
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: '入門アプリ',
      description: '会社、連絡先、ヘルプ記事。メニューにはプラットフォームのタスクとメモもあります。',
    },
  },
  permissions: {
    blank_member: {
      label: 'スターターのメンバー',
      description: '会社、連絡先、ヘルプ記事を閲覧・作成・編集します。',
    },
    blank_staff: {
      label: 'スターターのスタッフ',
      description: '会社、連絡先、ヘルプ記事を閲覧・エクスポートします。',
    },
  },
};
