// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';

/**
 * Starter translations — Korean (`ko`).
 *
 * AI-written from the English source. The tasks and notes entries of
 * the menu carry no label of their own, so they show the platform's
 * translations of `sys_task` and `sys_note`.
 */
export const ko: TranslationData = {
  packages: {
    'com.example.starter': { name: '입문 앱', description: '회사, 연락처, 도움말 문서와 함께 메뉴에 플랫폼의 작업과 메모가 있습니다.' },
  },
  objects: {
    biz_company: {
      label: '회사',
      pluralLabel: '회사',
      description: '조직이 함께 일하는 회사입니다.',
      fields: {
        name: { label: '회사명' },
        type: {
          label: '유형',
          options: { prospect: '잠재 고객', customer: '고객', partner: '파트너', supplier: '공급업체', other: '기타' },
        },
        industry: {
          label: '업종',
          options: {
            technology: '기술',
            manufacturing: '제조',
            retail: '소매',
            finance: '금융',
            healthcare: '의료',
            education: '교육',
            other: '기타',
          },
        },
        website: { label: '웹사이트' },
        phone: { label: '전화' },
        address: { label: '주소' },
        description: { label: '설명' },
        owner_id: { label: '소유자' },
      },
      _views: {
        all: { label: '모든 회사' },
        by_type: { label: '유형별 회사' },
      },
      _sections: {
        basic: { label: '기본 정보' },
        contact_info: { label: '연락처 정보' },
        more: { label: '더 보기' },
      },
    },
    biz_contact: {
      label: '연락처',
      pluralLabel: '연락처',
      description: '조직이 함께 일하는 회사의 사람입니다.',
      fields: {
        name: { label: '이름' },
        company: { label: '회사' },
        title: { label: '직함' },
        influence: {
          label: '영향력',
          options: { decision_maker: '의사 결정자', influencer: '영향력자', user: '사용자', other: '기타' },
        },
        email: { label: '이메일' },
        phone: { label: '전화' },
        notes: { label: '메모' },
        owner_id: { label: '소유자' },
      },
      _views: {
        all: { label: '모든 연락처' },
        by_influence: { label: '영향력별 연락처' },
      },
      _sections: {
        basic: { label: '기본 정보' },
        contact_info: { label: '연락처 정보' },
        more: { label: '더 보기' },
      },
    },
    biz_article: {
      label: '문서',
      pluralLabel: '문서',
      description: '도움말 문서: 사용 방법, 자주 묻는 질문 또는 참고 자료입니다.',
      fields: {
        title: { label: '제목' },
        body: { label: '본문' },
        category: {
          label: '범주',
          options: { how_to: '사용 방법', faq: '자주 묻는 질문', reference: '참고 자료' },
        },
        status: {
          label: '상태',
          options: { draft: '초안', published: '게시됨' },
        },
        owner_id: { label: '소유자' },
      },
      _views: {
        all: { label: '모든 문서' },
      },
      _sections: {
        basic: { label: '문서' },
        content: { label: '본문' },
      },
    },
  },
  apps: {
    biz_app: { label: '입문 앱', description: '회사, 연락처, 도움말 문서와 함께 메뉴에 플랫폼의 작업과 메모가 있습니다.' },
  },
  datasets: {
    biz_company_metrics: {
      label: '회사 지표',
      description: '유형별, 업종별 회사 수',
      dimensions: {
        type: { label: '유형', description: '조직에 대한 회사의 관계: 잠재 고객, 고객, 파트너, 공급업체 또는 기타.' },
        industry: { label: '업종', description: '회사의 업종: 기술, 제조, 소매, 금융, 의료, 교육 또는 기타. 업종이 없는 회사는 \'업종 없음\'으로 집계됩니다.' },
      },
      measures: {
        company_count: { label: '회사 수', description: '유형과 관계없는 회사 수입니다.' },
      },
    },
    biz_contact_metrics: {
      label: '연락처 지표',
      description: '회사별, 영향력별 연락처 수',
      dimensions: {
        company: { label: '회사', description: '연락처가 일하는 회사이며, 결과에는 회사 이름이 표시됩니다. 회사가 없는 연락처는 \'회사 없음\'으로 집계됩니다.' },
        influence: { label: '영향력', description: '회사 의사 결정에서 연락처의 영향력: 의사 결정자, 영향력자, 사용자 또는 기타.' },
      },
      measures: {
        contact_count: { label: '연락처 수', description: '연락처 수입니다.' },
      },
    },
  },
  dashboards: {
    biz_overview_dashboard: {
      label: '개요',
      description: '회사와 연락처를 한눈에.',
      widgets: {
        total_companies: { title: '회사', description: '유형과 관계없는 모든 회사입니다.' },
        customers: { title: '고객', description: '유형이 \'고객\'인 회사입니다.' },
        total_contacts: { title: '연락처', description: '모든 연락처입니다.' },
        companies_by_type: { title: '유형별 회사', description: '유형별 회사 수입니다.' },
        companies_by_industry: { title: '업종별 회사', description: '업종별 회사 분포입니다.' },
        contacts_by_company: { title: '회사별 연락처', description: '회사별 연락처 수입니다.' },
      },
    },
  },
  permissions: {
    biz_member: { label: '입문 앱 구성원', description: '회사, 연락처, 도움말 문서를 조회하고 만들고 편집합니다.' },
    biz_staff: { label: '입문 앱 직원', description: '회사, 연락처, 도움말 문서를 조회하고 내보냅니다.' },
  },
  knowledgeSources: {
    biz_articles: { label: '도움말 문서', description: '게시된 도움말 문서. 섹션마다 한 구절입니다.' },
  },
};
