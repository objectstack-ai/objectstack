import type { TranslationData } from '@objectstack/spec/system';

/**
 * Translations — Korean (`ko`).
 *
 * The objects section is the platform Starter app's, AI-written from the
 * English source. The package name is this project's own name, as
 * `objectstack.config.ts` writes it: translate it here when you have a name
 * for it in this language. The tasks and notes entries of the menu carry no
 * label of their own, so they show the platform's translations of
 * `sys_task` and `sys_note`.
 */
export const ko: TranslationData = {
  packages: {
    'com.example.blank': { name: 'Blank Starter' },
  },
  objects: {
    blank_company: {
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
    blank_contact: {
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
    blank_article: {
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
      },
    },
  },
  apps: {
    blank_starter_app: {
      label: '입문 앱',
      description: '회사, 연락처, 도움말 문서와 함께 메뉴에 플랫폼의 작업과 메모가 있습니다.',
    },
  },
  permissions: {
    blank_member: {
      label: '스타터 구성원',
      description: '회사, 연락처, 도움말 문서를 조회하고 만들고 편집합니다.',
    },
    blank_staff: {
      label: '스타터 직원',
      description: '회사, 연락처, 도움말 문서를 조회하고 내보냅니다.',
    },
  },
};
