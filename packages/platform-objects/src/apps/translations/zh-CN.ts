// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * 简体中文 (zh-CN) — Setup App Translations
 */
export const zhCN: TranslationData = {
  objects: zhCNObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('zh-CN'),
  apps: {
    workbench: {
      label: '工作台',
      description: '日常工作：任务、备忘与审批',
      navigation: {
        nav_workbench_home: { label: '首页' },
        nav_workbench_tasks: { label: '任务' },
        nav_workbench_notes: { label: '备忘' },
        nav_workbench_approvals: { label: '审批' },
        nav_workbench_people: { label: '通讯录' },
      },
    },
    account: {
      label: '账户',
      description: '个人安全与身份设置',
      navigation: {
        grp_account_inbox: { label: '收件箱' },
        grp_account_security: { label: '安全' },
        grp_account_developer: { label: '开发者' },
        grp_account_ai_assistant: { label: 'AI 助手' },
        grp_account_menu: { label: '账户菜单' },
        grp_account_menu_organization: { label: '组织' },
        grp_account_menu_admin: { label: '管理' },
        nav_account_menu_organizations: { label: '我的组织' },
        nav_account_menu_create_organization: { label: '创建组织' },
        nav_account_menu_settings: { label: '账户设置' },
        nav_account_menu_setup: { label: '系统设置' },
        nav_account_profile: { label: '个人资料' },
        nav_account_preferences: { label: '偏好' },
        nav_account_notification_settings: { label: '通知设置' },
        nav_account_memberships: { label: '我的组织' },
        nav_account_linked: { label: '已关联账户' },
        nav_account_sessions: { label: '活动会话' },
        nav_account_calendar_feeds: { label: '日历订阅' },
        nav_account_api_keys: { label: 'API 密钥' },
        nav_account_oauth_apps: { label: 'OAuth 应用' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: '连接 AI 助手' },
        nav_authorized_assistants: { label: '已授权的 AI 助手' },
        nav_account_approval_delegations: { label: '外出委派' },
      },
    },
    setup: {
      label: '系统设置',
      description: '平台设置与管理',
      navigation: {
        group_users_org: { label: '用户与组织', keywords: ['人员与组织'] },
        group_access_sharing: { label: '访问与共享', keywords: ['访问控制'] },
        group_apps_ai: { label: '应用与 AI', keywords: ['应用'] },
        group_routing_approvals: { label: '分派与审批', keywords: ['审批'] },
        group_audit_data: { label: '审计与数据', keywords: ['诊断'] },
        group_company: { label: '公司设置', keywords: ['配置'] },
        group_currency_units: { label: '货币与单位' },
        group_notifications: { label: '消息通知' },
        group_login_security: { label: '登录与安全' },
        group_integrations_dev: { label: '集成与开发', keywords: ['集成', '高级'] },
        nav_marketplace_browse: { label: '应用市场', keywords: ['浏览应用市场'] },
        nav_packages: { label: '已安装应用', keywords: ['软件包'] },
        nav_cloud_connection: { label: '云连接' },

        nav_system_overview: { label: '系统概览', keywords: ['总览'] },
        nav_connect_agent: { label: '连接 AI 助手' },

        nav_users: { label: '用户' },
        nav_organization: { label: '当前组织' },
        nav_business_units: { label: '业务单元', keywords: ['部门', '组织架构', '事业部'] },
        nav_teams: { label: '团队' },
        nav_organizations: { label: '所有组织' },
        nav_invitations: { label: '邀请' },

        nav_sharing_rules: { label: '共享规则' },
        nav_record_shares: { label: '共享明细', keywords: ['记录共享'] },
        nav_queues: { label: '工作队列', keywords: ['队列'] },
        nav_queue_members: { label: '队列成员' },
        nav_assignment_rules: { label: '分配规则' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'SSO 提供方' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123).
        nav_scim_credentials: { label: 'SCIM 凭据' },
        nav_api_keys: { label: 'API 密钥' },
        nav_access_overview: { label: '访问总览' },
        nav_upgrade_notices: { label: '应用升级提示' },
        nav_access_positions: { label: '岗位', keywords: ['岗位成员'] },
        nav_access_permission_sets: { label: '权限集', keywords: ['权限集授权'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: '审批请求', keywords: ['审批申请'] },
        nav_approval_actions: { label: '审批历史' },
        // `审批委派` is sys_approval_delegation's object label, the page the entry
        // opens (epic #39050); the former name stays a search word, shown as 「原名 …」.
        nav_approval_delegations: { label: '审批委派', keywords: ['审批委派（外出）'] },
        nav_settings_localization: { label: '语言与区域', keywords: ['本地化'] },
        nav_exchange_rates: { label: '汇率' },
        nav_units_of_measure: { label: '计量单位' },
        nav_standard_unit_settings: { label: '标准单位小数位', keywords: ['标准单位设置'] },
        nav_work_calendars: { label: '工作日历' },
        nav_work_calendar_exceptions: { label: '节假日与调休', keywords: ['日历例外'] },
        nav_settings_company: { label: '公司信息', keywords: ['公司'] },
        nav_settings_mail: { label: '邮件通道', keywords: ['邮件投递'] },
        nav_settings_sms: { label: '短信通道', keywords: ['短信投递'] },
        nav_settings_branding: { label: '品牌外观', keywords: ['品牌'] },
        nav_settings_auth: { label: '登录方式', keywords: ['认证'] },
        nav_settings_access_policy: { label: '访问策略' },
        nav_settings_calendar_feeds: { label: '日历订阅' },
        nav_settings_storage: { label: '文件存储' },
        nav_settings_ai: { label: 'AI 模型服务', keywords: ['AI 与向量化'] },
        nav_settings_knowledge: { label: '知识库' },
        nav_knowledge_sync_states: { label: '知识库同步状态' },
        nav_search_terms: { label: '检索词条' },
        nav_settings_lifecycle: { label: '数据保留', keywords: ['数据生命周期'] },
        nav_recycle_bin: { label: '回收站' },
        nav_job_runs: { label: '任务执行' },
        nav_settings_failing_jobs: { label: '任务失败提醒' },
        nav_public_forms: { label: '对外表单' },
        nav_notification_preferences: { label: '通知偏好' },
        nav_notification_templates: { label: '通知模板' },

        nav_sessions: { label: '会话', keywords: ['在线会话'] },
        nav_audit_logs: { label: '审计日志' },
        nav_notifications: { label: '发送记录', keywords: ['通知'] },
        nav_notification_events: { label: '通知事件' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `Webhook` stays the loanword deliberately, spelled as sys_webhook's own
        // zh-CN object label so the menu reads as the page it opens; this bundle
        // is where that choice is RECORDED rather than reached by falling back
        // (#5750).
        nav_webhooks: { label: 'Webhook' },
        nav_http_deliveries: { label: 'HTTP 投递' },
        nav_datasources: { label: '数据源' },
        nav_connector_credentials: { label: '连接器凭据' },
        nav_connector_connections: { label: '连接器连接' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'OAuth 应用' },
      },
    },
    studio: {
      label: '应用搭建',
      description: '面向开发者、分析师与实施者的元数据工作台',
      navigation: {
        group_overview: { label: '总览' },
        nav_app_builder: { label: '应用构建器' },
        nav_metadata_directory: { label: '全部元数据类型' },
        group_data_model: { label: '数据模型' },
        nav_objects: { label: '对象' },
        group_ux: { label: '用户体验' },
        nav_apps: { label: '应用' },
        nav_views: { label: '视图' },
        nav_pages: { label: '页面' },
        nav_dashboards: { label: '仪表盘' },
        nav_reports: { label: '报表' },
        nav_datasets: { label: '数据集' },
        group_logic: { label: '逻辑' },
        nav_actions: { label: '动作' },
        nav_hooks: { label: '钩子' },
        group_automation: { label: '自动化' },
        nav_flows: { label: '流程' },
        group_ai: { label: 'AI' },
        nav_agents: { label: '智能体' },
        nav_tools: { label: '工具' },
        nav_skills: { label: '技能' },
        group_developer: { label: '开发者' },
        nav_api_console: { label: 'API 控制台' },
        nav_flow_runs: { label: '流程运行记录' },
        nav_integrations: { label: '集成与 API' },
        group_integration: { label: '集成' },
        nav_email_templates: { label: '邮件模板' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: '工作台' },
    'com.objectstack.platform-objects.work': { name: '任务和备忘' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: '组织定制' },
  },

  books: {
    setup_manual: { label: '系统设置手册', groups: { all: { label: '文档' } } },
    studio_manual: { label: '应用搭建手册', groups: { all: { label: '文档' } } },
  },

  dashboards: {
    system_overview: {
      label: '系统概览',
      description: '平台运行状况、安全活动与最近审计事件',
      widgets: {
        widget_total_users: { title: '用户总数', description: '系统中已注册的用户总数' },
        widget_organizations: { title: '组织数', description: '平台上的组织总数' },
        widget_active_sessions: { title: '活跃会话', description: '当前活跃用户会话数量' },
        widget_packages_installed: { title: '已安装包', description: '项目中已激活的安装包数' },
        widget_login_events: { title: '登录事件', description: '审计日志中记录的认证事件' },
        widget_config_changes: { title: '配置变更', description: '系统配置修改' },
        widget_events_by_type: { title: '按操作分布的审计事件', description: '审计事件按操作类型分布' },
        widget_events_by_user: { title: '按用户分布的事件', description: '用户活动分布' },
        widget_recent_events: { title: '按操作统计的事件量', description: '按操作分组的事件量（登录、登出、配置等）' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: '日期范围' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: '用户指标',
      measures: {
        user_count: {
          label: '用户',
          description: '系统中记录的用户账号数，无论是否处于启用状态。',
        },
      },
    },
    sys_organization_metrics: {
      label: '组织指标',
      measures: {
        org_count: {
          label: '组织',
          description: '系统中记录的组织数；每个组织拥有各自的成员、数据和设置。',
        },
      },
    },
    sys_session_metrics: {
      label: '会话指标',
      measures: {
        session_count: {
          label: '会话',
          description: '系统中记录的登录会话数，每次从浏览器或设备登录产生一个会话。',
        },
      },
    },
    sys_package_installation_metrics: {
      label: '包安装指标',
      measures: {
        package_count: {
          label: '安装',
          description: '系统中记录的包安装数，每安装一个包记一次。',
        },
      },
    },
    sys_audit_log_metrics: {
      label: '审计日志指标',
      dimensions: {
        action: {
          label: '操作',
          description: '审计日志条目所记录的操作类型，例如创建、更新、删除、登录或配置变更。',
        },
        user_id: {
          label: '用户',
          description: '执行该审计操作的用户；平台自身写入的条目归入“系统”。',
        },
      },
      measures: {
        event_count: {
          label: '事件',
          description: '审计日志条目数；每个条目记录系统中的一次操作，由用户或平台自身执行。',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: '云连接',
      description: '将此运行时连接到 ObjectStack 控制平面，即可浏览并安装组织的私有包。',
    },
    connect_agent: {
      label: '连接 AI 助手',
      description: '在 Claude、豆包等 AI 助手里直接查数据、办事情。',
    },
    authorized_assistants: {
      label: '已授权的 AI 助手',
      subtitle: '你授权以你的身份操作的 AI 助手。撤销后，它就不能再访问本系统。',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: '用户' },
    sys_organization_detail: { label: '组织' },
    workbench_home: { label: '首页' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: '任务负责人',
      description: '把每个任务共享给它的负责人，负责人可以查看和编辑该任务。',
    },
  },
};
