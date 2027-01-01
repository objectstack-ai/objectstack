// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * Português do Brasil (pt-BR) — Setup App Translations
 */
export const ptBR: TranslationData = {
  objects: ptBRObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('pt-BR'),
  apps: {
    workbench: {
      label: 'Área de trabalho',
      description: 'Seu trabalho diário: tarefas, notas e aprovações',
      navigation: {
        nav_workbench_home: { label: 'Início' },
        nav_workbench_tasks: { label: 'Tarefas' },
        nav_workbench_notes: { label: 'Notas' },
        nav_workbench_approvals: { label: 'Aprovações' },
        nav_workbench_people: { label: 'Pessoas' },
      },
    },
    account: {
      label: 'Conta',
      description: 'Configurações pessoais de segurança e identidade',
      navigation: {
        grp_account_inbox: { label: 'Caixa de entrada' },
        grp_account_security: { label: 'Segurança' },
        grp_account_developer: { label: 'Desenvolvedor' },
        grp_account_ai_assistant: { label: 'Assistente de IA' },
        grp_account_menu: { label: 'Menu da conta' },
        grp_account_menu_organization: { label: 'Organização' },
        grp_account_menu_admin: { label: 'Administração' },
        nav_account_menu_organizations: { label: 'Minhas organizações' },
        nav_account_menu_create_organization: { label: 'Criar organização' },
        nav_account_menu_settings: { label: 'Configurações da conta' },
        nav_account_menu_setup: { label: 'Configuração' },
        nav_account_profile: { label: 'Perfil' },
        nav_account_preferences: { label: 'Preferências' },
        nav_account_notification_settings: { label: 'Configurações de notificação' },
        nav_account_memberships: { label: 'Minhas organizações' },
        nav_account_linked: { label: 'Contas vinculadas' },
        nav_account_sessions: { label: 'Sessões ativas' },
        nav_account_calendar_feeds: { label: 'Assinaturas de calendário' },
        nav_account_api_keys: { label: 'Chaves de API' },
        nav_account_oauth_apps: { label: 'Aplicativos OAuth' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'Conectar um assistente de IA' },
        nav_authorized_assistants: { label: 'Assistentes de IA autorizados' },
        nav_account_approval_delegations: { label: 'Fora do escritório' },
      },
    },
    setup: {
      label: 'Configuração',
      description: 'Configurações e administração da plataforma',
      navigation: {
        group_users_org: { label: 'Usuários e organização', keywords: ['Pessoas e organização'] },
        group_access_sharing: { label: 'Acesso e compartilhamento', keywords: ['Controle de acesso'] },
        group_apps_ai: { label: 'Apps e IA', keywords: ['Aplicativos'] },
        group_routing_approvals: { label: 'Atribuição e aprovações', keywords: ['Aprovações'] },
        group_audit_data: { label: 'Auditoria e dados', keywords: ['Diagnóstico'] },
        group_company: { label: 'Configurações da empresa', keywords: ['Configuração'] },
        group_currency_units: { label: 'Moedas e unidades' },
        group_notifications: { label: 'Notificações' },
        group_login_security: { label: 'Login e segurança' },
        group_integrations_dev: { label: 'Integrações e desenvolvimento', keywords: ['Integrações', 'Avançado'] },
        nav_marketplace_browse: { label: 'Explorar o Marketplace' },
        nav_packages: { label: 'Aplicativos instalados', keywords: ['Pacotes'] },
        nav_cloud_connection: { label: 'Conexão com a nuvem' },

        nav_system_overview: { label: 'Visão geral do sistema' },
        nav_connect_agent: { label: 'Conectar um assistente de IA' },

        nav_users: { label: 'Usuários' },
        nav_organization: { label: 'Organização' },
        nav_business_units: { label: 'Unidades de negócios', keywords: ['Departamento', 'Estrutura organizacional', 'Divisão'] },
        nav_teams: { label: 'Equipes' },
        nav_organizations: { label: 'Organizações' },
        nav_invitations: { label: 'Convites' },

        nav_sharing_rules: { label: 'Regras de compartilhamento' },
        nav_record_shares: { label: 'Detalhes de compartilhamento', keywords: ['Compartilhamentos de registros'] },
        nav_queues: { label: 'Filas de trabalho', keywords: ['Filas'] },
        nav_queue_members: { label: 'Membros da fila' },
        nav_assignment_rules: { label: 'Regras de atribuição' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'Provedores de SSO' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123). The short form
        // of `sys_scim_connection_credential.pluralLabel`.
        nav_scim_credentials: { label: 'Credenciais SCIM' },
        nav_api_keys: { label: 'Chaves de API' },
        nav_access_overview: { label: 'Visão geral de acesso' },
        nav_upgrade_notices: { label: 'Avisos de atualização' },
        nav_access_positions: { label: 'Cargos', keywords: ['Membros de cargos'] },
        nav_access_permission_sets: { label: 'Conjuntos de permissões', keywords: ['Concessões de conjuntos de permissões'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'Solicitações de aprovação' },
        nav_approval_actions: { label: 'Histórico de aprovações' },
        // `Delegações de aprovação` is sys_approval_delegation's object
        // plural label, the page the entry opens; the former name stays a
        // search word.
        nav_approval_delegations: { label: 'Delegações de aprovação', keywords: ['Delegações de aprovação (ausência)'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' pt-BR bundle (`setup-nav-hub-parity.test.ts`), so the
        // two delivery pages say Envio here while the HTTP log below says
        // Entregas, as sys_http_delivery's pt-BR object label does.
        nav_settings_localization: { label: 'Idioma e região', keywords: ['Localização'] },
        nav_exchange_rates: { label: 'Taxas de câmbio' },
        nav_units_of_measure: { label: 'Unidades de medida' },
        nav_standard_unit_settings: { label: 'Casas decimais das unidades padrão', keywords: ['Configurações de unidades padrão'] },
        nav_work_calendars: { label: 'Calendários de trabalho' },
        nav_work_calendar_exceptions: { label: 'Feriados e dias úteis compensados', keywords: ['Exceções de calendário'] },
        nav_settings_company: { label: 'Informações da empresa', keywords: ['Empresa'] },
        nav_settings_mail: { label: 'Canal de e-mail', keywords: ['Envio de e-mail'] },
        nav_settings_sms: { label: 'Canal de SMS', keywords: ['Envio de SMS'] },
        nav_settings_branding: { label: 'Identidade visual' },
        nav_settings_auth: { label: 'Métodos de login', keywords: ['Autenticação'] },
        nav_settings_access_policy: { label: 'Política de acesso' },
        nav_settings_calendar_feeds: { label: 'Assinaturas de calendário' },
        nav_settings_storage: { label: 'Armazenamento de arquivos' },
        nav_settings_ai: { label: 'Serviço de modelos de IA', keywords: ['IA e Embedder'] },
        nav_settings_knowledge: { label: 'Conhecimento' },
        nav_knowledge_sync_states: { label: 'Status de sincronização do conhecimento' },
        nav_search_terms: { label: 'Termos de pesquisa' },
        nav_settings_lifecycle: { label: 'Retenção de dados', keywords: ['Ciclo de vida dos dados'] },
        nav_recycle_bin: { label: 'Lixeira' },
        nav_job_runs: { label: 'Execuções de tarefas' },
        nav_settings_failing_jobs: { label: 'Tarefas com falha' },
        nav_public_forms: { label: 'Formulários públicos' },
        nav_notification_preferences: { label: 'Preferências de notificação' },
        nav_notification_templates: { label: 'Modelos de notificação' },

        nav_sessions: { label: 'Sessões', keywords: ['Sessões ativas'] },
        nav_audit_logs: { label: 'Log de auditoria' },
        nav_notifications: { label: 'Registro de envios', keywords: ['Notificações'] },
        nav_notification_events: { label: 'Eventos de notificação' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `Webhooks` is sys_webhook's own pt-BR object plural label, and this
        // bundle is where that choice is RECORDED rather than reached by falling
        // back (#5750).
        nav_webhooks: { label: 'Webhooks' },
        nav_http_deliveries: { label: 'Entregas HTTP' },
        nav_datasources: { label: 'Fontes de dados' },
        nav_connector_credentials: { label: 'Credenciais dos conectores' },
        nav_connector_connections: { label: 'Conexões dos conectores' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'Aplicativos OAuth' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'Ateliê de metadados para desenvolvedores, analistas e integradores',
      navigation: {
        group_overview: { label: 'Visão geral' },
        nav_app_builder: { label: 'Criador de aplicativos' },
        nav_metadata_directory: { label: 'Todos os tipos de metadados' },
        group_data_model: { label: 'Modelo de dados' },
        nav_objects: { label: 'Objetos' },
        group_ux: { label: 'Experiência do usuário' },
        nav_apps: { label: 'Aplicativos' },
        nav_views: { label: 'Visualizações' },
        nav_pages: { label: 'Páginas' },
        nav_dashboards: { label: 'Painéis' },
        nav_reports: { label: 'Relatórios' },
        nav_datasets: { label: 'Conjuntos de dados' },
        group_logic: { label: 'Lógica' },
        nav_actions: { label: 'Ações' },
        nav_hooks: { label: 'Hooks' },
        group_automation: { label: 'Automação' },
        nav_flows: { label: 'Fluxos' },
        group_ai: { label: 'IA' },
        nav_agents: { label: 'Agentes' },
        nav_tools: { label: 'Ferramentas' },
        nav_skills: { label: 'Habilidades' },
        group_developer: { label: 'Desenvolvedor' },
        nav_api_console: { label: 'Console da API' },
        nav_flow_runs: { label: 'Execuções de fluxos' },
        nav_integrations: { label: 'Integrações e API' },
        group_integration: { label: 'Integração' },
        nav_email_templates: { label: 'Modelos de e-mail' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'Área de trabalho' },
    'com.objectstack.platform-objects.work': { name: 'Tarefas e notas' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'Personalizações da organização' },
  },

  books: {
    setup_manual: { label: 'Manual de configuração', groups: { all: { label: 'Documentação' } } },
    studio_manual: { label: 'Manual do App Studio', groups: { all: { label: 'Documentação' } } },
  },

  dashboards: {
    system_overview: {
      label: 'Visão geral do sistema',
      description: 'Integridade da plataforma, atividade de segurança e eventos de auditoria recentes',
      widgets: {
        widget_total_users: { title: 'Total de usuários', description: 'Número total de usuários cadastrados no sistema' },
        widget_organizations: { title: 'Organizações', description: 'Número total de organizações na plataforma' },
        widget_active_sessions: { title: 'Sessões ativas', description: 'Número de sessões de usuário ativas no momento' },
        widget_packages_installed: { title: 'Pacotes instalados', description: 'Instalações de pacotes ativas nos projetos' },
        widget_login_events: { title: 'Eventos de login', description: 'Eventos de autenticação registrados pelo log de auditoria' },
        widget_config_changes: { title: 'Alterações de configuração', description: 'Alterações na configuração do sistema' },
        widget_events_by_type: { title: 'Eventos de auditoria por ação', description: 'Distribuição dos eventos de auditoria por tipo de ação' },
        widget_events_by_user: { title: 'Eventos por usuário', description: 'Distribuição da atividade entre os usuários' },
        widget_recent_events: { title: 'Volume de eventos por ação', description: 'Volume de eventos agrupado por ação (login, logout, config, …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'Período' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'Métricas de usuários',
      measures: {
        user_count: {
          label: 'Número de usuários',
          description: 'Número de contas de usuário registradas, ativas ou não.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'Métricas de organizações',
      measures: {
        org_count: {
          label: 'Número de organizações',
          description: 'Número de organizações registradas; cada uma tem seus próprios membros, dados e configurações.',
        },
      },
    },
    sys_session_metrics: {
      label: 'Métricas de sessões',
      measures: {
        session_count: {
          label: 'Número de sessões',
          description: 'Número de sessões de login registradas, uma por login feito em um navegador ou dispositivo.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'Métricas de instalações de pacotes',
      measures: {
        package_count: {
          label: 'Número de instalações',
          description: 'Número de instalações de pacotes registradas, uma por pacote instalado.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'Métricas do log de auditoria',
      dimensions: {
        action: {
          label: 'Tipo de ação',
          description: 'Tipo de ação registrada por uma entrada do log de auditoria, como criar, atualizar, excluir, fazer login ou alterar a configuração.',
        },
        user_id: {
          label: 'Usuário',
          description: 'Usuário que realizou a ação auditada; as entradas gravadas pela própria plataforma são agrupadas em "Sistema".',
        },
      },
      measures: {
        event_count: {
          label: 'Número de eventos',
          description: 'Número de entradas do log de auditoria; cada uma registra uma ação realizada no sistema por um usuário ou pela própria plataforma.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'Conexão com a nuvem',
      description: 'Conecte este runtime a um plano de controle do ObjectStack para explorar os pacotes privados da sua organização e instalá-los aqui.',
    },
    connect_agent: {
      label: 'Conectar um assistente de IA',
      description: 'Consulte dados e resolva tarefas neste sistema a partir do Claude, do Doubao e de outros assistentes de IA.',
    },
    authorized_assistants: {
      label: 'Assistentes de IA autorizados',
      subtitle: 'Os assistentes de IA que você autorizou a agir como você. Revogue um e ele não poderá mais acessar este sistema.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'Usuário' },
    sys_organization_detail: { label: 'Organização' },
    workbench_home: { label: 'Início' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'Responsável pela tarefa',
      description: 'Compartilha cada tarefa com o responsável, que pode lê-la e editá-la.',
    },
  },
};
