// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { frObjects } from './fr.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * Français (fr) — Setup App Translations
 */
export const fr: TranslationData = {
  objects: frObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('fr'),
  apps: {
    workbench: {
      label: 'Espace de travail',
      description: 'Votre travail quotidien : tâches, notes et approbations',
      navigation: {
        nav_workbench_home: { label: 'Accueil' },
        nav_workbench_tasks: { label: 'Tâches' },
        nav_workbench_notes: { label: 'Notes' },
        nav_workbench_approvals: { label: 'Approbations' },
        nav_workbench_people: { label: 'Annuaire' },
      },
    },
    account: {
      label: 'Compte',
      description: 'Paramètres personnels de sécurité et d’identité',
      navigation: {
        grp_account_inbox: { label: 'Boîte de réception' },
        grp_account_security: { label: 'Sécurité' },
        grp_account_developer: { label: 'Développeur' },
        grp_account_ai_assistant: { label: 'Assistant IA' },
        grp_account_menu: { label: 'Menu du compte' },
        grp_account_menu_organization: { label: 'Organisation' },
        grp_account_menu_admin: { label: 'Administration' },
        nav_account_menu_organizations: { label: 'Mes organisations' },
        nav_account_menu_create_organization: { label: 'Créer une organisation' },
        nav_account_menu_settings: { label: 'Paramètres du compte' },
        nav_account_menu_setup: { label: 'Configuration' },
        nav_account_profile: { label: 'Profil' },
        nav_account_preferences: { label: 'Préférences' },
        nav_account_notification_settings: { label: 'Paramètres de notification' },
        nav_account_memberships: { label: 'Mes organisations' },
        nav_account_linked: { label: 'Comptes liés' },
        nav_account_sessions: { label: 'Sessions actives' },
        nav_account_calendar_feeds: { label: 'Abonnements d’agenda' },
        nav_account_api_keys: { label: 'Clés API' },
        nav_account_oauth_apps: { label: 'Applications OAuth' },
        // Contributed at runtime by `@objectstack/mcp` into
        // `grp_account_ai_assistant`; the Setup twin's key does not answer for the
        // Account app (one `apps.<app>.navigation` namespace per app).
        nav_connect_agent: { label: 'Connecter un assistant IA' },
        nav_authorized_assistants: { label: 'Assistants IA autorisés' },
        nav_account_approval_delegations: { label: 'Absence du bureau' },
      },
    },
    setup: {
      label: 'Configuration',
      description: 'Paramètres et administration de la plateforme',
      navigation: {
        group_users_org: { label: 'Utilisateurs et organisation', keywords: ['Personnes et organisation'] },
        group_access_sharing: { label: 'Accès et partage', keywords: ['Contrôle d’accès'] },
        group_apps_ai: { label: 'Applications et IA', keywords: ['Applications'] },
        group_routing_approvals: { label: 'Affectation et approbations', keywords: ['Approbations'] },
        group_audit_data: { label: 'Audit et données', keywords: ['Diagnostics'] },
        group_company: { label: 'Paramètres de l’entreprise', keywords: ['Configuration'] },
        group_currency_units: { label: 'Devises et unités' },
        group_notifications: { label: 'Notifications' },
        group_login_security: { label: 'Connexion et sécurité' },
        group_integrations_dev: { label: 'Intégrations et développement', keywords: ['Intégrations', 'Avancé'] },
        nav_marketplace_browse: { label: 'Parcourir la Marketplace' },
        nav_packages: { label: 'Applications installées', keywords: ['Packages'] },
        nav_cloud_connection: { label: 'Connexion au cloud' },

        nav_system_overview: { label: 'Aperçu du système' },
        nav_connect_agent: { label: 'Connecter un assistant IA' },

        nav_users: { label: 'Utilisateurs' },
        nav_organization: { label: 'Organisation' },
        nav_business_units: { label: 'Unités commerciales', keywords: ['Département', 'Organigramme', 'Division'] },
        nav_teams: { label: 'Équipes' },
        nav_organizations: { label: 'Organisations' },
        nav_invitations: { label: 'Invitations' },

        nav_sharing_rules: { label: 'Règles de partage' },
        nav_record_shares: { label: 'Détail des partages', keywords: ['Partages d’enregistrements'] },
        nav_queues: { label: 'Files de travail', keywords: ['Files d’attente'] },
        nav_queue_members: { label: 'Membres de file d’attente' },
        nav_assignment_rules: { label: 'Règles d’attribution' },
        // Conditionally contributed by `@objectstack/plugin-auth` (only when an
        // external IdP is wired), so `check:app-nav-i18n` cannot see it — see
        // the rationale in `en.ts` (#6659). Wording matches this locale's
        // `sys_sso_provider.pluralLabel`.
        nav_sso_providers: { label: 'Fournisseurs SSO' },
        // Conditionally contributed by plugin-auth (only while SCIM is wired),
        // the same case as the entry above; see `en.ts` (#31123). The short form
        // of `sys_scim_connection_credential.pluralLabel`.
        nav_scim_credentials: { label: 'Identifiants SCIM' },
        nav_api_keys: { label: 'Clés API' },
        nav_access_overview: { label: "Vue d'ensemble des accès" },
        nav_upgrade_notices: { label: 'Avis de mise à niveau' },
        nav_access_positions: { label: 'Postes', keywords: ['Membres des postes'] },
        nav_access_permission_sets: { label: 'Ensembles d’autorisations', keywords: ['Octroi des ensembles d’autorisations'] },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'Demandes d’approbation' },
        nav_approval_actions: { label: 'Historique des approbations' },
        // `Délégations d’approbation` is sys_approval_delegation's object
        // plural label, the page the entry opens; the former name stays a
        // search word.
        nav_approval_delegations: { label: 'Délégations d’approbation', keywords: ['Délégations d’approbation (absence)'] },

        // Each nav_settings_* entry reads as its hub card's title in
        // service-settings' fr bundle (`setup-nav-hub-parity.test.ts`), so the
        // two delivery pages say Envoi here while the HTTP log below says
        // Livraisons, as sys_http_delivery's fr object label does.
        nav_settings_localization: { label: 'Langue et région', keywords: ['Localisation'] },
        nav_exchange_rates: { label: 'Taux de change' },
        nav_units_of_measure: { label: 'Unités de mesure' },
        nav_standard_unit_settings: { label: 'Décimales des unités standard', keywords: ['Paramètres des unités standard'] },
        nav_work_calendars: { label: 'Calendriers de travail' },
        nav_work_calendar_exceptions: { label: 'Jours fériés et jours ouvrés déplacés', keywords: ['Exceptions de calendrier'] },
        nav_settings_company: { label: 'Informations sur l’entreprise', keywords: ['Entreprise'] },
        nav_settings_mail: { label: 'Canal e-mail', keywords: ['Envoi des e-mails'] },
        nav_settings_sms: { label: 'Canal SMS', keywords: ['Envoi des SMS'] },
        nav_settings_branding: { label: 'Image de marque' },
        nav_settings_auth: { label: 'Méthodes de connexion', keywords: ['Authentification'] },
        nav_settings_access_policy: { label: 'Politique d’accès' },
        nav_settings_calendar_feeds: { label: 'Abonnements d’agenda' },
        nav_settings_storage: { label: 'Stockage des fichiers' },
        nav_settings_ai: { label: 'Service de modèles d’IA', keywords: ['IA et Embedder'] },
        nav_settings_knowledge: { label: 'Connaissances' },
        nav_knowledge_sync_states: { label: 'État de synchronisation des connaissances' },
        nav_search_terms: { label: 'Termes de recherche' },
        nav_settings_lifecycle: { label: 'Conservation des données', keywords: ['Cycle de vie des données'] },
        nav_recycle_bin: { label: 'Corbeille' },
        nav_job_runs: { label: 'Exécutions de tâches' },
        nav_settings_failing_jobs: { label: 'Tâches en échec' },
        nav_public_forms: { label: 'Formulaires publics' },
        nav_notification_preferences: { label: 'Préférences de notification' },
        nav_notification_templates: { label: 'Modèles de notification' },

        nav_sessions: { label: 'Sessions', keywords: ['Sessions actives'] },
        nav_audit_logs: { label: 'Journal d’audit' },
        nav_notifications: { label: 'Journal des envois', keywords: ['Notifications'] },
        nav_notification_events: { label: 'Événements de notification' },

        // Integrations — contributed at RUNTIME by the owning capability
        // plugins (ADR-0029 K2), so no static walk of SETUP_APP can see them.
        // `Webhooks` is sys_webhook's own fr object plural label, and this
        // bundle is where that choice is RECORDED rather than reached by falling
        // back (#5750).
        nav_webhooks: { label: 'Webhooks' },
        nav_http_deliveries: { label: 'Livraisons HTTP' },
        nav_datasources: { label: 'Sources de données' },
        nav_connector_credentials: { label: 'Identifiants des connecteurs' },
        nav_connector_connections: { label: 'Connexions des connecteurs' },
        nav_slack: { label: 'Slack' },

        nav_oauth_apps: { label: 'Applications OAuth' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'Atelier de métadonnées pour les développeurs, les analystes et les intégrateurs',
      navigation: {
        group_overview: { label: 'Aperçu' },
        nav_app_builder: { label: 'Créateur d’applications' },
        nav_metadata_directory: { label: 'Tous les types de métadonnées' },
        group_data_model: { label: 'Modèle de données' },
        nav_objects: { label: 'Objets' },
        group_ux: { label: 'Expérience utilisateur' },
        nav_apps: { label: 'Applications' },
        nav_views: { label: 'Vues' },
        nav_pages: { label: 'Pages' },
        nav_dashboards: { label: 'Tableaux de bord' },
        nav_reports: { label: 'Rapports' },
        nav_datasets: { label: 'Jeux de données' },
        group_logic: { label: 'Logique' },
        nav_actions: { label: 'Actions' },
        nav_hooks: { label: 'Hooks' },
        group_automation: { label: 'Automatisation' },
        nav_flows: { label: 'Flux' },
        group_ai: { label: 'IA' },
        nav_agents: { label: 'Agents' },
        nav_tools: { label: 'Outils' },
        nav_skills: { label: 'Compétences' },
        group_developer: { label: 'Développeur' },
        nav_api_console: { label: 'Console API' },
        nav_flow_runs: { label: 'Exécutions de flux' },
        nav_integrations: { label: 'Intégrations et API' },
        group_integration: { label: 'Intégration' },
        nav_email_templates: { label: 'Modèles d’e-mail' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'Espace de travail' },
    'com.objectstack.platform-objects.work': { name: 'Tâches et notes' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'Personnalisations de l’organisation' },
  },

  books: {
    setup_manual: { label: 'Manuel de configuration', groups: { all: { label: 'Documentation' } } },
    studio_manual: { label: 'Manuel d’App Studio', groups: { all: { label: 'Documentation' } } },
  },

  dashboards: {
    system_overview: {
      label: 'Aperçu du système',
      description: 'État de la plateforme, activité de sécurité et événements d’audit récents',
      widgets: {
        widget_total_users: { title: 'Total des utilisateurs', description: 'Nombre total d’utilisateurs inscrits dans le système' },
        widget_organizations: { title: 'Organisations', description: 'Nombre total d’organisations sur la plateforme' },
        widget_active_sessions: { title: 'Sessions actives', description: 'Nombre de sessions utilisateur actuellement actives' },
        widget_packages_installed: { title: 'Packages installés', description: 'Installations de packages actives dans les projets' },
        widget_login_events: { title: 'Événements de connexion', description: 'Événements d’authentification enregistrés par le journal d’audit' },
        widget_config_changes: { title: 'Modifications de configuration', description: 'Modifications de la configuration du système' },
        widget_events_by_type: { title: 'Événements d’audit par action', description: 'Répartition des événements d’audit par type d’action' },
        widget_events_by_user: { title: 'Événements par utilisateur', description: 'Répartition de l’activité entre les utilisateurs' },
        widget_recent_events: { title: 'Volume d’événements par action', description: 'Volume d’événements regroupé par action (login, logout, config, …)' },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'Période' },
      },
    },
  },

  datasets: {
    sys_user_metrics: {
      label: 'Indicateurs des utilisateurs',
      measures: {
        user_count: {
          label: 'Nombre d’utilisateurs',
          description: 'Nombre de comptes utilisateur enregistrés, actifs ou non.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'Indicateurs des organisations',
      measures: {
        org_count: {
          label: 'Nombre d’organisations',
          description: 'Nombre d’organisations enregistrées ; chacune possède ses propres membres, données et paramètres.',
        },
      },
    },
    sys_session_metrics: {
      label: 'Indicateurs des sessions',
      measures: {
        session_count: {
          label: 'Nombre de sessions',
          description: 'Nombre de sessions de connexion enregistrées, une par connexion depuis un navigateur ou un appareil.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'Indicateurs des installations de packages',
      measures: {
        package_count: {
          label: 'Nombre d’installations',
          description: 'Nombre d’installations de paquets enregistrées, une par paquet installé.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'Indicateurs du journal d’audit',
      dimensions: {
        action: {
          label: 'Type d’action',
          description: 'Type d’action enregistré par une entrée du journal d’audit, par exemple une création, une modification, une suppression, une connexion ou un changement de configuration.',
        },
        user_id: {
          label: 'Utilisateur',
          description: 'Utilisateur qui a effectué l’action auditée ; les entrées écrites par la plateforme elle-même sont regroupées sous « Système ».',
        },
      },
      measures: {
        event_count: {
          label: 'Nombre d’événements',
          description: 'Nombre d’entrées du journal d’audit ; chacune enregistre une action effectuée dans le système, par un utilisateur ou par la plateforme elle-même.',
        },
      },
    },
  },

  pages: {
    cloud_connection_settings: {
      label: 'Connexion au cloud',
      description: 'Connectez ce runtime à un plan de contrôle ObjectStack pour parcourir les packages privés de votre organisation et les installer ici.',
    },
    connect_agent: {
      label: 'Connecter un assistant IA',
      description: 'Consultez les données de ce système et faites avancer vos tâches depuis Claude, Doubao et d’autres assistants IA.',
    },
    authorized_assistants: {
      label: 'Assistants IA autorisés',
      subtitle: 'Les assistants IA que vous avez autorisés à agir en votre nom. Révoquez-en un et il ne pourra plus accéder à ce système.',
    },

    // Platform record pages (#15743) -- see `en.ts` for the key set.
    sys_user_detail: { label: 'Utilisateur' },
    sys_organization_detail: { label: 'Organisation' },
    workbench_home: { label: 'Accueil' },
  },

  sharingRules: {
    sys_task_assignee: {
      label: 'Responsable de la tâche',
      description: 'Partage chaque tâche avec son responsable, qui peut la lire et la modifier.',
    },
  },
};
