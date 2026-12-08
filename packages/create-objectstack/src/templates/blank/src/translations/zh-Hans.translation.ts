import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Simplified Chinese (`zh-Hans`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const zhHans: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
      label: '公司',
      pluralLabel: '公司',
      description: '与本组织往来的公司。',
      fields: {
        name: { label: '公司名称' },
        type: {
          label: '类型',
          options: { prospect: '潜在客户', customer: '客户', partner: '合作伙伴', supplier: '供应商', other: '其他' },
        },
        industry: {
          label: '行业',
          options: {
            technology: '科技',
            manufacturing: '制造',
            retail: '零售',
            finance: '金融',
            healthcare: '医疗',
            education: '教育',
            other: '其他',
          },
        },
        website: { label: '网站' },
        phone: { label: '电话' },
        address: { label: '地址' },
        description: { label: '描述' },
        owner_id: { label: '负责人' },
      },
      _views: {
        all: { label: '全部公司' },
        by_type: { label: '按类型看板' },
      },
      _sections: {
        basic: { label: '基本信息' },
        contact_info: { label: '联系方式' },
        more: { label: '更多' },
      },
    },
    blank_contact: {
      label: '联系人',
      pluralLabel: '联系人',
      description: '往来公司里的人，不是本组织的员工。',
      fields: {
        name: { label: '姓名' },
        company: { label: '所属公司' },
        title: { label: '职位' },
        influence: {
          label: '影响力',
          options: { decision_maker: '决策人', influencer: '影响者', user: '使用者', other: '其他' },
        },
        email: { label: '邮箱' },
        phone: { label: '电话' },
        notes: { label: '备注' },
        owner_id: { label: '负责人' },
      },
      _views: {
        all: { label: '全部联系人' },
        by_influence: { label: '按影响力看板' },
      },
      _sections: {
        basic: { label: '基本信息' },
        contact_info: { label: '联系方式' },
        more: { label: '更多' },
      },
    },
    blank_article: {
      label: '知识文章',
      pluralLabel: '知识文章',
      description: '帮助文章：操作指南、常见问题或参考资料。',
      fields: {
        title: { label: '标题' },
        body: { label: '正文' },
        category: {
          label: '分类',
          options: { how_to: '操作指南', faq: '常见问题', reference: '参考资料' },
        },
        status: {
          label: '状态',
          options: { draft: '草稿', published: '已发布' },
        },
        owner_id: { label: '负责人' },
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
      label: '入门应用',
      description: '公司、联系人与知识文章，菜单中附带平台的任务和备注。',
    },
  },
  permissions: {
    blank_member: {
      label: '入门示例成员',
      description: '查看、新建并编辑公司、联系人与知识文章。',
    },
    blank_staff: {
      label: '入门示例员工',
      description: '查看并导出公司、联系人与知识文章。',
    },
  },
};
