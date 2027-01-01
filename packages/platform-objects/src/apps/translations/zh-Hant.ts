// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * 繁體中文 (zh-Hant) — Setup App Translations
 */
export const zhHant: TranslationData = {
  objects: zhHantObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('zh-Hant'),
  apps: {
    workbench: {
      label: '工作台',
      description: '日常工作：任務、備忘與審批',
      navigation: {
        nav_workbench_home: { label: '首頁' },
        nav_workbench_tasks: { label: '任務' },
        nav_workbench_notes: { label: '備忘' },
        nav_workbench_approvals: { label: '審批' },
        nav_workbench_people: { label: '通訊錄' },
      },
    },
    account: {
      label: '帳戶',
      description: '個人安全與身分設定',
      navigation: {
        grp_account_inbox: { label: '收件匣' },
        grp_account_security: { label: '安全' },
        grp_account_developer: { label: '開發者' },
        grp_account_ai_assistant: { label: 'AI 助理' },
        grp_account_menu: { label: '帳戶選單' },
        grp_account_menu_organization: { label: '組織' },
        grp_account_menu_admin: { label: '管理' },
        nav_account_menu_organizations: { label: '我的組織' },
        nav_account_menu_create_organization: { label: '建立組織' },
        nav_account_menu_settings: { label: '帳戶設定' },
        nav_account_menu_setup: { label: '系統設定' },
        nav_account_profile: { label: '個人資料' },
        nav_account_preferences: { label: '偏好' },
        nav_account_notification_settings: { label: '通知設定' },
        nav_account_memberships: { label: '我的組織' },
        nav_account_linked: { label: '已關聯帳戶' },
        nav_account_sessions: { label: '使用中的工作階段' },
        nav_account_calendar_feeds: { label: '行事曆訂閱' },
        nav_account_api_keys: { label: 'API 金鑰' },
        nav_account_oauth_apps: { label: 'OAuth 應用程式' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: '連接 AI 助理' },
        nav_authorized_assistants: { label: '已授權的 AI 助理' },
        nav_account_approval_delegations: { label: '外出委派' },
      },
    },
    setup: {
      label: '系統設定',
      description: '平台設定與管理',
      navigation: {
        group_users_org: { label: '使用者與組織', keywords: ['人員與組織'] },
        group_access_sharing: { label: '訪問與共享', keywords: ['存取控制'] },
        group_apps_ai: { label: '應用程式與 AI', keywords: ['應用程式'] },
        group_routing_approvals: { label: '分派與審批', keywords: ['核准'] },
        group_audit_data: { label: '稽核與資料', keywords: ['診斷'] },
        group_company: { label: '公司設定', keywords: ['設定'] },
        group_currency_units: { label: '貨幣與單位' },
        group_notifications: { label: '訊息通知' },
        group_login_security: { label: '登入與安全' },
        group_integrations_dev: { label: '整合與開發', keywords: ['整合', '進階'] },
        nav_marketplace_browse: { label: '應用程式市場', keywords: ['瀏覽應用程式市場'] },
        nav_packages: { label: '已安裝應用程式', keywords: ['套件'] },
        nav_cloud_connection: { label: '雲端連線' },

        nav_system_overview: { label: '系統概覽', keywords: ['總覽'] },
        nav_connect_agent: { label: '連接 AI 助理' },

        nav_users: { label: '使用者' },
        nav_organization: { label: '目前組織' },
        nav_business_units: { label: '業務單位', keywords: ['部門', '組織架構', '事業部'] },
        nav_teams: { label: '團隊' },
        nav_organizations: { label: '所有組織' },
        nav_invitations: { label: '邀請' },

        nav_sharing_rules: { label: '共用規則' },
        nav_record_shares: { label: '共用明細', keywords: ['記錄共用'] },
        nav_queues: { label: '工作佇列', keywords: ['佇列'] },
        nav_queue_members: { label: '佇列成員' },
        nav_assignment_rules: { label: '指派規則' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'SSO 提供方' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123).
        nav_scim_credentials: { label: 'SCIM 憑證' },
        nav_api_keys: { label: 'API 金鑰' },
        nav_access_overview: { label: '訪問總覽' },
        nav_upgrade_notices: { label: '應用升級提示' },
        nav_access_positions: { label: '職位', keywords: ['職位成員'] },
        nav_access_permission_sets: { label: '權限集', keywords: ['權限集授權'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: '核准請求' },
        nav_approval_actions: { label: '核准歷史' },
        // `核准委派` is sys_approval_delegation's object label, the page the entry
        // opens (epic #39050); the former name stays a search word, shown as 「原名 …」.
        nav_approval_delegations: { label: '核准委派', keywords: ['核准委派（外出）'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' zh-Hant bundle (`setup-nav-hub-parity.test.ts`), so
        // the two delivery pages say 投遞 here while the HTTP log below says 傳送,
        // as sys_http_delivery's zh-Hant object label does.
        nav_settings_localization: { label: '語言與地區', keywords: ['在地化'] },
        nav_exchange_rates: { label: '匯率' },
        nav_units_of_measure: { label: '計量單位' },
        nav_standard_unit_settings: { label: '標準單位小數位數', keywords: ['標準單位設定'] },
        nav_work_calendars: { label: '工作日曆' },
        nav_work_calendar_exceptions: { label: '節假日與補班', keywords: ['日曆例外'] },
        nav_settings_company: { label: '公司資訊', keywords: ['公司'] },
        nav_settings_mail: { label: '郵件通道', keywords: ['郵件投遞'] },
        nav_settings_sms: { label: '簡訊通道', keywords: ['簡訊投遞'] },
        nav_settings_branding: { label: '品牌外觀', keywords: ['品牌'] },
        nav_settings_auth: { label: '登入方式', keywords: ['驗證'] },
        nav_settings_access_policy: { label: '存取原則' },
        nav_settings_calendar_feeds: { label: '行事曆訂閱' },
        nav_settings_storage: { label: '檔案儲存' },
        nav_settings_ai: { label: 'AI 模型服務', keywords: ['AI 與 Embedder'] },
        nav_settings_knowledge: { label: '知識庫' },
        nav_knowledge_sync_states: { label: '知識庫同步狀態' },
        nav_search_terms: { label: '檢索詞條' },
        nav_settings_lifecycle: { label: '資料保留', keywords: ['資料生命週期'] },
        nav_recycle_bin: { label: '回收站' },
        nav_job_runs: { label: '任務執行' },
        nav_settings_failing_jobs: { label: '任務失敗提醒' },
        nav_public_forms: { label: '對外表單' },
        nav_notification_preferences: { label: '通知偏好設定' },
        nav_notification_templates: { label: '通知範本' },

        nav_sessions: { label: '工作階段', keywords: ['線上工作階段'] },
        nav_audit_logs: { label: '稽核日誌' },
        nav_notifications: { label: '傳送記錄', keywords: ['通知'] },
        nav_notification_events: { label: '通知事件' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `Webhook` stays the loanword deliberately, as in zh-CN: spelled as
        // sys_webhook's own zh-Hant object label, and this bundle is where that
        // choice is RECORDED rather than reached by falling back (#5750).
        nav_webhooks: { label: 'Webhook' },
        nav_http_deliveries: { label: 'HTTP 傳送' },
        nav_datasources: { label: '資料來源' },
        nav_connector_credentials: { label: '連接器憑證' },
        nav_connector_connections: { label: '連接器連線' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'OAuth 應用程式' },
      },
    },
    studio: {
      label: '應用搭建',
      description: '供開發者、分析師與導入人員使用的中繼資料工作台',
      navigation: {
        group_overview: { label: '總覽' },
        nav_app_builder: { label: '應用程式建構器' },
        nav_metadata_directory: { label: '全部中繼資料類型' },
        group_data_model: { label: '資料模型' },
        nav_objects: { label: '物件' },
        group_ux: { label: '使用者體驗' },
        nav_apps: { label: '應用程式' },
        nav_views: { label: '檢視' },
        nav_pages: { label: '頁面' },
        nav_dashboards: { label: '儀表板' },
        nav_reports: { label: '報表' },
        nav_datasets: { label: '資料集' },
        group_logic: { label: '邏輯' },
        nav_actions: { label: '動作' },
        nav_hooks: { label: '掛鉤' },
        group_automation: { label: '自動化' },
        nav_flows: { label: '流程' },
        group_ai: { label: 'AI' },
        nav_agents: { label: 'AI 智慧體' },
        nav_tools: { label: '工具' },
        nav_skills: { label: '技能' },
        group_developer: { label: '開發者' },
        nav_api_console: { label: 'API 控制台' },
        nav_flow_runs: { label: '流程執行記錄' },
        nav_integrations: { label: '整合與 API' },
        group_integration: { label: '整合' },
        nav_email_templates: { label: '郵件範本' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: '工作台' },
    'com.objectstack.platform-objects.work': { name: '任務與備忘' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: '組織定製' },
  },

  books: {
    setup_manual: { label: '系統設定手冊', groups: { all: { label: '文件' } } },
    studio_manual: { label: '應用搭建手冊', groups: { all: { label: '文件' } } },
  },

  dashboards: {
    system_overview: {
      label: '系統概覽',
      description: '平台健康狀況、安全活動與最近的稽核事件',
      widgets: {
        widget_total_users: { title: '使用者總數', description: '系統中已註冊的使用者總數' },
        widget_organizations: { title: '組織數', description: '平台上的組織總數' },
        widget_active_sessions: { title: '活躍工作階段', description: '目前活躍使用者工作階段數量' },
        widget_packages_installed: { title: '已安裝套件', description: '專案中已啟用的安裝套件數' },
        widget_login_events: { title: '登入事件', description: '稽核日誌中記錄的驗證事件' },
        widget_config_changes: { title: '設定變更', description: '系統設定修改' },
        widget_events_by_type: { title: '依操作分佈的稽核事件', description: '稽核事件依操作類型分佈' },
        widget_events_by_user: { title: '依使用者分佈的事件', description: '使用者活動分佈' },
        widget_recent_events: { title: '依操作統計的事件量', description: '依操作分組的事件量（登入、登出、設定等）' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: '日期範圍' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: '使用者指標',
      measures: {
        user_count: {
          label: '使用者',
          description: '系統中記錄的使用者帳號數，無論是否處於啟用狀態。',
        },
      },
    },
    sys_organization_metrics: {
      label: '組織指標',
      measures: {
        org_count: {
          label: '組織',
          description: '系統中記錄的組織數；每個組織擁有各自的成員、資料和設定。',
        },
      },
    },
    sys_session_metrics: {
      label: '工作階段指標',
      measures: {
        session_count: {
          label: '工作階段',
          description: '系統中記錄的登入工作階段數，每次從瀏覽器或裝置登入產生一個工作階段。',
        },
      },
    },
    sys_package_installation_metrics: {
      label: '套件安裝指標',
      measures: {
        package_count: {
          label: '安裝',
          description: '系統中記錄的套件安裝數，每安裝一個套件記一次。',
        },
      },
    },
    sys_audit_log_metrics: {
      label: '稽核日誌指標',
      dimensions: {
        action: {
          label: '操作',
          description: '稽核記錄項目所記錄的操作類型，例如建立、更新、刪除、登入或設定變更。',
        },
        user_id: {
          label: '使用者',
          description: '執行該稽核操作的使用者；平台自身寫入的項目歸入「系統」。',
        },
      },
      measures: {
        event_count: {
          label: '事件',
          description: '稽核記錄項目數；每個項目記錄系統中的一次操作，由使用者或平台自身執行。',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: '雲端連線',
      description: '將此執行階段連接到 ObjectStack 控制平面，即可瀏覽並安裝組織的私有套件。',
    },
    connect_agent: {
      label: '連接 AI 助理',
      description: '在 Claude、豆包等 AI 助理裡直接查資料、辦事情。',
    },
    authorized_assistants: {
      label: '已授權的 AI 助理',
      subtitle: '你授權以你的身分操作的 AI 助理。撤銷後，它就不能再存取本系統。',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: '使用者' },
    sys_organization_detail: { label: '組織' },
    workbench_home: { label: '首頁' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: '任務負責人',
      description: '將每個任務共享給其負責人，負責人可以檢視和編輯該任務。',
    },
  },
};
