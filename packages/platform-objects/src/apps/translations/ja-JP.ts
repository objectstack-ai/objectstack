// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * 日本語 (ja-JP) — Setup App Translations
 */
export const jaJP: TranslationData = {
  objects: jaJPObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('ja-JP'),
  apps: {
    workbench: {
      label: 'ワークベンチ',
      description: '日々の仕事：タスク、メモ、承認',
      navigation: {
        nav_workbench_home: { label: 'ホーム' },
        nav_workbench_tasks: { label: 'タスク' },
        nav_workbench_notes: { label: 'メモ' },
        nav_workbench_approvals: { label: '承認' },
        nav_workbench_people: { label: '連絡先' },
      },
    },
    account: {
      label: 'アカウント',
      description: '個人のセキュリティとアイデンティティ設定',
      navigation: {
        grp_account_inbox: { label: '受信箱' },
        grp_account_security: { label: 'セキュリティ' },
        grp_account_developer: { label: '開発者' },
        grp_account_ai_assistant: { label: 'AI アシスタント' },
        grp_account_menu: { label: 'アカウントメニュー' },
        grp_account_menu_organization: { label: '組織' },
        grp_account_menu_admin: { label: '管理' },
        nav_account_menu_organizations: { label: 'マイ組織' },
        nav_account_menu_create_organization: { label: '組織を作成' },
        nav_account_menu_settings: { label: 'アカウント設定' },
        nav_account_menu_setup: { label: 'セットアップ' },
        nav_account_profile: { label: 'プロフィール' },
        nav_account_preferences: { label: '設定' },
        nav_account_notification_settings: { label: '通知設定' },
        nav_account_memberships: { label: '所属組織' },
        nav_account_linked: { label: '連携アカウント' },
        nav_account_sessions: { label: 'アクティブセッション' },
        nav_account_calendar_feeds: { label: 'カレンダー購読' },
        nav_account_api_keys: { label: 'API キー' },
        nav_account_oauth_apps: { label: 'OAuth アプリケーション' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'AI アシスタントを接続' },
        nav_authorized_assistants: { label: '承認済みの AI アシスタント' },
        nav_account_approval_delegations: { label: '不在時の委任' },
      },
    },
    setup: {
      label: 'セットアップ',
      description: 'プラットフォーム設定と管理',
      navigation: {
        group_users_org: { label: 'ユーザーと組織', keywords: ['ユーザーと組織'] },
        group_access_sharing: { label: 'アクセスと共有', keywords: ['アクセス制御'] },
        group_apps_ai: { label: 'アプリと AI', keywords: ['アプリ'] },
        group_routing_approvals: { label: '割り当てと承認', keywords: ['承認'] },
        group_audit_data: { label: '監査とデータ', keywords: ['診断'] },
        group_company: { label: '会社設定', keywords: ['構成'] },
        group_currency_units: { label: '通貨と単位' },
        group_notifications: { label: '通知' },
        group_login_security: { label: 'ログインとセキュリティ' },
        group_integrations_dev: { label: '連携と開発', keywords: ['統合', '詳細'] },
        nav_marketplace_browse: { label: 'マーケットプレイスを閲覧' },
        nav_packages: { label: 'インストール済みアプリ', keywords: ['パッケージ'] },
        nav_cloud_connection: { label: 'クラウド接続' },

        nav_system_overview: { label: 'システム概要' },
        nav_connect_agent: { label: 'AI アシスタントを接続' },

        nav_users: { label: 'ユーザー' },
        nav_organization: { label: '現在の組織' },
        nav_business_units: { label: 'ビジネスユニット', keywords: ['部門', '組織図', '事業部'] },
        nav_teams: { label: 'チーム' },
        nav_organizations: { label: 'すべての組織' },
        nav_invitations: { label: '招待' },

        nav_sharing_rules: { label: '共有ルール' },
        nav_record_shares: { label: '共有の明細', keywords: ['レコード共有'] },
        nav_queues: { label: '作業キュー', keywords: ['キュー'] },
        nav_queue_members: { label: 'キューメンバー' },
        nav_assignment_rules: { label: '割り当てルール' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'SSO プロバイダー' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123).
        nav_scim_credentials: { label: 'SCIM 資格情報' },
        nav_api_keys: { label: 'API キー' },
        nav_access_overview: { label: 'アクセス概要' },
        nav_upgrade_notices: { label: 'アップグレード通知' },
        nav_access_positions: { label: '役職', keywords: ['ポジションのメンバー'] },
        nav_access_permission_sets: { label: '権限セット', keywords: ['権限セットの付与'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: '承認リクエスト', keywords: ['リクエスト'] },
        nav_approval_actions: { label: '承認履歴' },
        nav_approval_delegations: { label: '承認の委任', keywords: ['委任 (不在時)'] },
        nav_settings_localization: { label: '言語と地域', keywords: ['ローカリゼーション'] },
        nav_exchange_rates: { label: '為替レート' },
        nav_units_of_measure: { label: '計量単位' },
        nav_standard_unit_settings: { label: '標準単位の小数桁数', keywords: ['標準単位の設定'] },
        nav_work_calendars: { label: '稼働カレンダー' },
        nav_work_calendar_exceptions: { label: '祝日と振替出勤', keywords: ['カレンダー例外'] },
        nav_settings_company: { label: '会社情報', keywords: ['会社'] },
        nav_settings_mail: { label: 'メールチャネル', keywords: ['メール配信'] },
        nav_settings_sms: { label: 'SMS チャネル', keywords: ['SMS 配信'] },
        nav_settings_branding: { label: 'ブランディング' },
        nav_settings_auth: { label: 'サインイン方法', keywords: ['認証'] },
        nav_settings_access_policy: { label: 'アクセスポリシー' },
        nav_settings_calendar_feeds: { label: 'カレンダー購読' },
        nav_settings_storage: { label: 'ファイルストレージ' },
        nav_settings_ai: { label: 'AI モデルサービス', keywords: ['AI と Embedder'] },
        nav_settings_knowledge: { label: 'ナレッジ' },
        nav_knowledge_sync_states: { label: 'ナレッジ同期状況' },
        nav_search_terms: { label: '検索語' },
        nav_settings_lifecycle: { label: 'データ保持', keywords: ['データライフサイクル'] },
        nav_recycle_bin: { label: 'ごみ箱' },
        nav_job_runs: { label: 'ジョブ実行' },
        nav_settings_failing_jobs: { label: 'ジョブ失敗の通知' },
        nav_public_forms: { label: '公開フォーム' },
        nav_notification_preferences: { label: '通知設定' },
        nav_notification_templates: { label: '通知テンプレート' },

        nav_sessions: { label: 'セッション', keywords: ['アクティブなセッション'] },
        nav_audit_logs: { label: '監査ログ' },
        nav_notifications: { label: '送信履歴', keywords: ['通知'] },
        nav_notification_events: { label: '通知イベント' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2); gated by `pnpm check:app-nav-i18n` (#5750).
        nav_webhooks: { label: 'ウェブフック' },
        nav_http_deliveries: { label: 'HTTP 配信' },
        nav_datasources: { label: 'データソース' },
        nav_connector_credentials: { label: 'コネクタ認証情報' },
        nav_connector_connections: { label: 'コネクタ接続' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'OAuth アプリケーション' },
      },
    },
    studio: {
      label: 'App Studio',
      description: '開発者・アナリスト・実装担当者向けのメタデータワークベンチ',
      navigation: {
        group_overview: { label: '概要' },
        nav_app_builder: { label: 'アプリビルダー' },
        nav_metadata_directory: { label: 'すべてのメタデータタイプ' },
        group_data_model: { label: 'データモデル' },
        nav_objects: { label: 'オブジェクト' },
        group_ux: { label: 'ユーザー体験' },
        nav_apps: { label: 'アプリ' },
        nav_views: { label: 'ビュー' },
        nav_pages: { label: 'ページ' },
        nav_dashboards: { label: 'ダッシュボード' },
        nav_reports: { label: 'レポート' },
        nav_datasets: { label: 'データセット' },
        group_logic: { label: 'ロジック' },
        nav_actions: { label: 'アクション' },
        nav_hooks: { label: 'フック' },
        group_automation: { label: '自動化' },
        nav_flows: { label: 'フロー' },
        group_ai: { label: 'AI' },
        nav_agents: { label: 'エージェント' },
        nav_tools: { label: 'ツール' },
        nav_skills: { label: 'スキル' },
        group_developer: { label: '開発者' },
        nav_api_console: { label: 'API コンソール' },
        nav_flow_runs: { label: 'フロー実行履歴' },
        nav_integrations: { label: '連携と API' },
        group_integration: { label: '連携' },
        nav_email_templates: { label: 'メールテンプレート' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'ワークベンチ' },
    'com.objectstack.platform-objects.work': { name: 'タスクとメモ' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: '組織のカスタマイズ' },
  },

  books: {
    setup_manual: { label: 'セットアップマニュアル', groups: { all: { label: 'ドキュメント' } } },
    studio_manual: { label: 'App Studio マニュアル', groups: { all: { label: 'ドキュメント' } } },
  },

  dashboards: {
    system_overview: {
      label: 'システム概要',
      description: 'プラットフォームの健全性、セキュリティ活動、最近の監査イベント',
      widgets: {
        widget_total_users: { title: 'ユーザー総数', description: 'システムに登録されたユーザーの総数' },
        widget_organizations: { title: '組織', description: 'プラットフォーム上の組織総数' },
        widget_active_sessions: { title: 'アクティブセッション', description: '現在アクティブなユーザーセッション数' },
        widget_packages_installed: { title: 'インストール済みパッケージ', description: 'プロジェクトでアクティブなパッケージインストール数' },
        widget_login_events: { title: 'ログインイベント', description: '監査ログに記録された認証イベント' },
        widget_config_changes: { title: '構成変更', description: 'システム構成の変更' },
        widget_events_by_type: { title: 'アクション別監査イベント', description: 'アクションタイプ別の監査イベント分布' },
        widget_events_by_user: { title: 'ユーザー別イベント', description: 'ユーザー別アクティビティ分布' },
        widget_recent_events: { title: 'アクション別イベント件数', description: 'アクション別にグループ化されたイベント件数（ログイン、ログアウト、構成など）' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: '日付範囲' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'ユーザーの指標',
      measures: {
        user_count: {
          label: 'ユーザー',
          description: '登録されているユーザーアカウントの数（有効・無効を問いません）。',
        },
      },
    },
    sys_organization_metrics: {
      label: '組織の指標',
      measures: {
        org_count: {
          label: '組織',
          description: '登録されている組織の数。各組織はそれぞれ独自のメンバー、データ、設定を持ちます。',
        },
      },
    },
    sys_session_metrics: {
      label: 'セッションの指標',
      measures: {
        session_count: {
          label: 'セッション',
          description: '記録されているサインインセッションの数。ブラウザーやデバイスからのサインインごとに 1 つ作成されます。',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'パッケージインストールの指標',
      measures: {
        package_count: {
          label: 'インストール',
          description: '記録されているパッケージのインストール数。インストールされたパッケージごとに 1 件です。',
        },
      },
    },
    sys_audit_log_metrics: {
      label: '監査ログの指標',
      dimensions: {
        action: {
          label: 'アクション',
          description: '監査ログのエントリが記録する操作の種類（作成、更新、削除、ログイン、設定変更など）。',
        },
        user_id: {
          label: 'ユーザー',
          description: '監査対象の操作を行ったユーザー。プラットフォーム自身が書き込んだエントリは「システム」にまとめられます。',
        },
      },
      measures: {
        event_count: {
          label: 'イベント',
          description: '監査ログのエントリ数。各エントリは、ユーザーまたはプラットフォーム自身がシステムで行った 1 回の操作を記録します。',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'クラウド接続',
      description:
        'このランタイムを ObjectStack コントロールプレーンに接続すると、組織のプライベートパッケージを閲覧してここにインストールできます。',
    },
    connect_agent: {
      label: 'AI アシスタントを接続',
      description: 'Claude や Doubao などの AI アシスタントから、このシステムのデータを調べたり用事を済ませたりできます。',
    },
    authorized_assistants: {
      label: '承認済みの AI アシスタント',
      subtitle: 'あなたとして操作することを許可した AI アシスタントです。取り消すと、このシステムにアクセスできなくなります。',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'ユーザー' },
    sys_organization_detail: { label: '組織' },
    workbench_home: { label: 'ホーム' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'タスクの担当者',
      description: '各タスクをその担当者と共有します。担当者はタスクを閲覧および編集できます。',
    },
  },
};
