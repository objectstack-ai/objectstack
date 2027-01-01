// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { koObjects } from './ko.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * 한국어 (ko) — Setup App Translations
 */
export const ko: TranslationData = {
  objects: koObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('ko'),
  apps: {
    workbench: {
      label: '워크벤치',
      description: '일상 업무: 작업, 메모, 승인',
      navigation: {
        nav_workbench_home: { label: '홈' },
        nav_workbench_tasks: { label: '작업' },
        nav_workbench_notes: { label: '메모' },
        nav_workbench_approvals: { label: '승인' },
        nav_workbench_people: { label: '주소록' },
      },
    },
    account: {
      label: '계정',
      description: '개인 보안 및 ID 설정',
      navigation: {
        grp_account_inbox: { label: '받은편지함' },
        grp_account_security: { label: '보안' },
        grp_account_developer: { label: '개발자' },
        grp_account_ai_assistant: { label: 'AI 어시스턴트' },
        grp_account_menu: { label: '계정 메뉴' },
        grp_account_menu_organization: { label: '조직' },
        grp_account_menu_admin: { label: '관리' },
        nav_account_menu_organizations: { label: '내 조직' },
        nav_account_menu_create_organization: { label: '조직 만들기' },
        nav_account_menu_settings: { label: '계정 설정' },
        nav_account_menu_setup: { label: '설정' },
        nav_account_profile: { label: '프로필' },
        nav_account_preferences: { label: '환경설정' },
        nav_account_notification_settings: { label: '알림 설정' },
        nav_account_memberships: { label: '내 조직' },
        nav_account_linked: { label: '연결된 계정' },
        nav_account_sessions: { label: '활성 세션' },
        nav_account_calendar_feeds: { label: '캘린더 구독' },
        nav_account_api_keys: { label: 'API 키' },
        nav_account_oauth_apps: { label: 'OAuth 애플리케이션' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'AI 어시스턴트 연결' },
        nav_authorized_assistants: { label: '승인된 AI 어시스턴트' },
        nav_account_approval_delegations: { label: '부재 중 위임' },
      },
    },
    setup: {
      label: '설정',
      description: '플랫폼 설정 및 관리',
      navigation: {
        group_users_org: { label: '사용자 및 조직', keywords: ['사용자 및 조직'] },
        group_access_sharing: { label: '액세스 및 공유', keywords: ['액세스 제어'] },
        group_apps_ai: { label: '앱 및 AI', keywords: ['앱'] },
        group_routing_approvals: { label: '배정 및 승인', keywords: ['승인'] },
        group_audit_data: { label: '감사 및 데이터', keywords: ['진단'] },
        group_company: { label: '회사 설정', keywords: ['구성'] },
        group_currency_units: { label: '통화 및 단위' },
        group_notifications: { label: '알림' },
        group_login_security: { label: '로그인 및 보안' },
        group_integrations_dev: { label: '통합 및 개발', keywords: ['통합', '고급'] },
        nav_marketplace_browse: { label: '마켓플레이스 둘러보기' },
        nav_packages: { label: '설치된 앱', keywords: ['패키지'] },
        nav_cloud_connection: { label: '클라우드 연결' },

        nav_system_overview: { label: '시스템 개요' },
        nav_connect_agent: { label: 'AI 어시스턴트 연결' },

        nav_users: { label: '사용자' },
        nav_organization: { label: '현재 조직' },
        nav_business_units: { label: '사업부', keywords: ['부서', '조직도', '본부'] },
        nav_teams: { label: '팀' },
        nav_organizations: { label: '전체 조직' },
        nav_invitations: { label: '초대' },

        nav_sharing_rules: { label: '공유 규칙' },
        nav_record_shares: { label: '공유 내역', keywords: ['레코드 공유'] },
        nav_queues: { label: '작업 대기열', keywords: ['대기열'] },
        nav_queue_members: { label: '대기열 구성원' },
        nav_assignment_rules: { label: '배정 규칙' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'SSO 공급자' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123). The short form
        // of `sys_scim_connection_credential.pluralLabel`.
        nav_scim_credentials: { label: 'SCIM 자격 증명' },
        nav_api_keys: { label: 'API 키' },
        nav_access_overview: { label: '액세스 개요' },
        nav_upgrade_notices: { label: '업그레이드 알림' },
        nav_access_positions: { label: '직위', keywords: ['직위 구성원'] },
        nav_access_permission_sets: { label: '권한 세트', keywords: ['권한 세트 부여'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: '승인 요청' },
        nav_approval_actions: { label: '승인 기록' },
        // `승인 위임` is sys_approval_delegation's object
        // plural label, the page the entry opens; the former name stays a
        // search word.
        nav_approval_delegations: { label: '승인 위임', keywords: ['승인 위임(부재)'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' ko bundle (`setup-nav-hub-parity.test.ts`), so the
        // two delivery pages say 전송 here, as does the HTTP log below, which
        // reads as sys_http_delivery's ko object label.
        nav_settings_localization: { label: '언어 및 지역', keywords: ['현지화'] },
        nav_exchange_rates: { label: '환율' },
        nav_units_of_measure: { label: '측정 단위' },
        nav_standard_unit_settings: { label: '표준 단위 소수 자릿수', keywords: ['표준 단위 설정'] },
        nav_work_calendars: { label: '근무 캘린더' },
        nav_work_calendar_exceptions: { label: '공휴일 및 대체 근무일', keywords: ['캘린더 예외'] },
        nav_settings_company: { label: '회사 정보', keywords: ['회사'] },
        nav_settings_mail: { label: '이메일 채널', keywords: ['메일 전송'] },
        nav_settings_sms: { label: 'SMS 채널', keywords: ['SMS 전송'] },
        nav_settings_branding: { label: '브랜딩' },
        nav_settings_auth: { label: '로그인 방법', keywords: ['인증'] },
        nav_settings_access_policy: { label: '액세스 정책' },
        nav_settings_calendar_feeds: { label: '캘린더 구독' },
        nav_settings_storage: { label: '파일 저장소' },
        nav_settings_ai: { label: 'AI 모델 서비스', keywords: ['AI 및 Embedder'] },
        nav_settings_knowledge: { label: '지식' },
        nav_knowledge_sync_states: { label: '지식 동기화 상태' },
        nav_search_terms: { label: '검색어' },
        nav_settings_lifecycle: { label: '데이터 보존', keywords: ['데이터 수명 주기'] },
        nav_recycle_bin: { label: '휴지통' },
        nav_job_runs: { label: '작업 실행' },
        nav_settings_failing_jobs: { label: '작업 실패 알림' },
        nav_public_forms: { label: '공개 양식' },
        nav_notification_preferences: { label: '알림 기본 설정' },
        nav_notification_templates: { label: '알림 템플릿' },

        nav_sessions: { label: '세션', keywords: ['활성 세션'] },
        nav_audit_logs: { label: '감사 로그' },
        nav_notifications: { label: '발송 기록', keywords: ['알림'] },
        nav_notification_events: { label: '알림 이벤트' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `웹훅` is sys_webhook's own ko object plural label, and this bundle is
        // where that choice is RECORDED rather than reached by falling back
        // (#5750).
        nav_webhooks: { label: '웹훅' },
        nav_http_deliveries: { label: 'HTTP 전송' },
        nav_datasources: { label: '데이터 소스' },
        nav_connector_credentials: { label: '커넥터 자격 증명' },
        nav_connector_connections: { label: '커넥터 연결' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'OAuth 애플리케이션' },
      },
    },
    studio: {
      label: 'App Studio',
      description: '개발자, 분석가, 구현 담당자를 위한 메타데이터 작업대',
      navigation: {
        group_overview: { label: '개요' },
        nav_app_builder: { label: '앱 빌더' },
        nav_metadata_directory: { label: '모든 메타데이터 유형' },
        group_data_model: { label: '데이터 모델' },
        nav_objects: { label: '객체' },
        group_ux: { label: '사용자 경험' },
        nav_apps: { label: '앱' },
        nav_views: { label: '뷰' },
        nav_pages: { label: '페이지' },
        nav_dashboards: { label: '대시보드' },
        nav_reports: { label: '보고서' },
        nav_datasets: { label: '데이터 세트' },
        group_logic: { label: '로직' },
        nav_actions: { label: '작업' },
        nav_hooks: { label: '훅' },
        group_automation: { label: '자동화' },
        nav_flows: { label: '플로우' },
        group_ai: { label: 'AI' },
        nav_agents: { label: '에이전트' },
        nav_tools: { label: '도구' },
        nav_skills: { label: '스킬' },
        group_developer: { label: '개발자' },
        nav_api_console: { label: 'API 콘솔' },
        nav_flow_runs: { label: '플로우 실행' },
        nav_integrations: { label: '통합 및 API' },
        group_integration: { label: '통합' },
        nav_email_templates: { label: '이메일 템플릿' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: '워크벤치' },
    'com.objectstack.platform-objects.work': { name: '작업 및 메모' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: '조직 맞춤 설정' },
  },

  books: {
    setup_manual: { label: '설정 설명서', groups: { all: { label: '문서' } } },
    studio_manual: { label: 'App Studio 설명서', groups: { all: { label: '문서' } } },
  },

  dashboards: {
    system_overview: {
      label: '시스템 개요',
      description: '플랫폼 상태, 보안 활동, 최근 감사 이벤트',
      widgets: {
        widget_total_users: { title: '전체 사용자', description: '시스템에 등록된 전체 사용자 수' },
        widget_organizations: { title: '조직', description: '플랫폼의 전체 조직 수' },
        widget_active_sessions: { title: '활성 세션', description: '현재 활성 상태인 사용자 세션 수' },
        widget_packages_installed: { title: '설치된 패키지', description: '모든 프로젝트의 활성 패키지 설치' },
        widget_login_events: { title: '로그인 이벤트', description: '감사 로그가 기록한 인증 이벤트' },
        widget_config_changes: { title: '구성 변경', description: '시스템 구성 변경 사항' },
        widget_events_by_type: { title: '작업별 감사 이벤트', description: '작업 유형별 감사 이벤트 분포' },
        widget_events_by_user: { title: '사용자별 이벤트', description: '사용자별 활동 분포' },
        widget_recent_events: { title: '작업별 이벤트 양', description: '작업별로 묶은 이벤트 양(로그인, 로그아웃, 구성, …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: '기간' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: '사용자 지표',
      measures: {
        user_count: {
          label: '사용자',
          description: '등록된 사용자 계정 수(활성 여부와 관계없음).',
        },
      },
    },
    sys_organization_metrics: {
      label: '조직 지표',
      measures: {
        org_count: {
          label: '조직',
          description: '등록된 조직 수. 각 조직은 고유한 구성원, 데이터, 설정을 가집니다.',
        },
      },
    },
    sys_session_metrics: {
      label: '세션 지표',
      measures: {
        session_count: {
          label: '세션',
          description: '기록된 로그인 세션 수. 브라우저나 기기에서 로그인할 때마다 하나씩 생깁니다.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: '패키지 설치 지표',
      measures: {
        package_count: {
          label: '설치',
          description: '기록된 패키지 설치 수. 설치된 패키지마다 1건입니다.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: '감사 로그 지표',
      dimensions: {
        action: {
          label: '작업',
          description: '감사 로그 항목이 기록하는 작업 유형(예: 생성, 업데이트, 삭제, 로그인, 구성 변경).',
        },
        user_id: {
          label: '사용자',
          description: '감사 대상 작업을 수행한 사용자. 플랫폼이 직접 기록한 항목은 "시스템"으로 묶입니다.',
        },
      },
      measures: {
        event_count: {
          label: '이벤트',
          description: '감사 로그 항목 수. 각 항목은 사용자나 플랫폼 자체가 시스템에서 수행한 작업 하나를 기록합니다.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: '클라우드 연결',
      description: '이 런타임을 ObjectStack 컨트롤 플레인에 연결하면 조직의 비공개 패키지를 둘러보고 여기에 설치할 수 있습니다.',
    },
    connect_agent: {
      label: 'AI 어시스턴트 연결',
      description: 'Claude, Doubao 등 AI 어시스턴트에서 바로 이 시스템의 데이터를 조회하고 일을 처리하세요.',
    },
    authorized_assistants: {
      label: '승인된 AI 어시스턴트',
      subtitle: '나로서 작업하도록 허용한 AI 어시스턴트입니다. 철회하면 더 이상 이 시스템에 접근할 수 없습니다.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: '사용자' },
    sys_organization_detail: { label: '조직' },
    workbench_home: { label: '홈' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: '작업 담당자',
      description: '각 작업을 담당자와 공유합니다. 담당자는 작업을 보고 편집할 수 있습니다.',
    },
  },
};
