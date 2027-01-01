// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Recorded source hashes for `pt-BR` (#8765, Option B).
 *
 * Each entry is the digest of the `en.ts` SOURCE STRING that the `pt-BR`
 * translation at that path was made from. `setup.translation.ts` compares them
 * against the current source when it assembles the served bundle: a mismatch
 * marks that leaf stale and serves the source string in its place
 * (`withSourceFallback`), which is the same degradation an untranslated key
 * already produces.
 *
 * ## Maintaining this file
 *
 * **Re-translated a string?** Update the value in `pt-BR.ts` AND the digest
 * here — that pair is what "record the source hash at translation time" means,
 * and it is what makes this locale recover on its own while the others keep
 * falling back. The new digest is
 * `collectSourceHashes(en)['<path>']` (exported from `source-hash.ts`).
 *
 * **Added a brand-new translation?** No entry is needed. A path with no
 * recorded hash is LEGACY-TRUSTED and served verbatim — the ruling's explicit
 * rule, so that translations predating this mechanism did not all degrade the
 * day it landed. An entry recorded now is strictly better (it will catch the
 * NEXT source edit), but its absence never marks anything stale.
 *
 * ⚠️ Do not "fix" a mismatch by refreshing the digest alone. That records that
 * the current translation was made from the current source, which is exactly
 * the false claim this mechanism exists to detect — the served text would go
 * back to being silently wrong.
 *
 * ## Which table wins for a path that appears in BOTH
 *
 * **This one.** A `--no-objects-only` extract records provenance for whatever
 * sections it generated, so since #16872 a path under `apps` / `dashboards` /
 * `pages` can carry an entry in `<locale>.source-hashes.generated.ts` as well
 * as here. The two are read by two predicates over two tables and neither
 * consults the other, so "wins" is a question about what a HUMAN maintains:
 * maintain the digest HERE, exactly as this header already says, and ignore the
 * generated one — it is regenerated from the tree on every extract and any
 * edit to it is overwritten.
 *
 * The overlap cannot serve wrong text. The generated table only ever records a
 * leaf whose bytes are still a copy of a source revision, so the only paths
 * that can appear in both are the ones a translator deliberately left equal to
 * the English source; for those, both predicates substitute the SAME source
 * string and the served bytes are identical either way. Re-translate such a
 * leaf and the next extract drops its generated entry by itself, leaving this
 * table the only claim about it.
 *
 * Recorded when this locale was translated (#30512): every path the `pt-BR`
 * bundle authors carries the digest of the source string it was translated
 * from, so the first source edit under any of them is caught here rather than
 * served as a superseded translation.
 */
export const ptBRSourceHashes: Readonly<Record<string, string>> = {
  'apps.account.label': 'ae88af048bfd5d64',
  'apps.account.description': 'd5fa9893662325fd',
  'apps.account.navigation.grp_account_inbox.label': '34dc7a0b58ada93b',
  'apps.account.navigation.grp_account_security.label': '0c463f40cccfdf86',
  'apps.account.navigation.grp_account_developer.label': '59668ec5af5afb55',
  'apps.account.navigation.grp_account_ai_assistant.label': 'cff764b13822a259',
  'apps.account.navigation.nav_account_profile.label': '2c92f019ece4d044',
  'apps.account.navigation.nav_account_memberships.label': '86164fcd38e0378d',
  'apps.account.navigation.nav_account_linked.label': '58ca623b89e9ff5c',
  'apps.account.navigation.nav_account_sessions.label': '05a759e3a230615e',
  'apps.account.navigation.nav_account_api_keys.label': '8cda9851248b0490',
  'apps.account.navigation.nav_account_oauth_apps.label': '1b26cce61a4c10eb',
  'apps.account.navigation.nav_connect_agent.label': 'a4542422fb5e8a68',
  'apps.account.navigation.nav_account_approval_delegations.label': 'aa944716f9e24c12',
  'apps.setup.label': 'e4bb0d8bcd47c273',
  'apps.setup.description': 'deacdfc679232a4a',
  'apps.setup.navigation.group_users_org.label': '0319b6b83dc6d419',
  'apps.setup.navigation.group_access_sharing.label': '1b327a86538c8799',
  'apps.setup.navigation.group_apps_ai.label': '9a72ed19ba9c78b5',
  'apps.setup.navigation.group_routing_approvals.label': 'f4c3fc86150a067a',
  'apps.setup.navigation.group_audit_data.label': '907b6f0bb492a8b7',
  'apps.setup.navigation.group_company.label': '51357bad83fcaa20',
  'apps.setup.navigation.group_currency_units.label': '05f3d81d414dfc78',
  'apps.setup.navigation.group_notifications.label': 'e0fdb90b1d31078d',
  'apps.setup.navigation.group_login_security.label': 'c20a3fe111222f9d',
  'apps.setup.navigation.group_integrations_dev.label': '108f3557a21159e3',
  'apps.setup.navigation.nav_marketplace_browse.label': '2afbe021f5419fdd',
  'apps.setup.navigation.nav_packages.label': '93bd5d458e05db60',
  'apps.setup.navigation.nav_cloud_connection.label': '3a7caad0cb98e71d',
  'apps.setup.navigation.nav_system_overview.label': '574b2a4b7fb7f979',
  'apps.setup.navigation.nav_connect_agent.label': 'a4542422fb5e8a68',
  'apps.setup.navigation.nav_users.label': 'eee81f7307a66c40',
  'apps.setup.navigation.nav_organization.label': '3e55836156e1c1de',
  'apps.setup.navigation.nav_business_units.label': '46e0cd2344b40e77',
  'apps.setup.navigation.nav_teams.label': '3fe8519872f65108',
  'apps.setup.navigation.nav_organizations.label': '07488357631b973d',
  'apps.setup.navigation.nav_invitations.label': '4ebb9fd13de7a546',
  'apps.setup.navigation.nav_sharing_rules.label': 'ceaa66fa5f1df4ad',
  'apps.setup.navigation.nav_record_shares.label': '382589141ff5720f',
  'apps.setup.navigation.nav_queues.label': '50e575093410fc8c',
  'apps.setup.navigation.nav_queue_members.label': '46715e86f5231603',
  'apps.setup.navigation.nav_assignment_rules.label': '1779fe384b23954f',
  'apps.setup.navigation.nav_sso_providers.label': '7b06b6a6abf53ba4',
  'apps.setup.navigation.nav_scim_credentials.label': '2d94a32c33ca2957',
  'apps.setup.navigation.nav_api_keys.label': '8cda9851248b0490',
  'apps.setup.navigation.nav_access_overview.label': '8d05315e33a52bd7',
  'apps.setup.navigation.nav_upgrade_notices.label': '582f0aa5b6963337',
  'apps.setup.navigation.nav_access_positions.label': '517a2743f949b5f0',
  'apps.setup.navigation.nav_access_permission_sets.label': '4addfe2b8b28b78a',
  'apps.setup.navigation.nav_approval_requests.label': 'fe02648e29d6ad82',
  'apps.setup.navigation.nav_approval_actions.label': '3c41f72671237b79',
  'apps.setup.navigation.nav_approval_delegations.label': 'f07fec3ffd74e6db',
  'apps.setup.navigation.nav_settings_localization.label': '8001ca4f9a27b2a0',
  'apps.setup.navigation.nav_exchange_rates.label': '6d043e1f08434720',
  'apps.setup.navigation.nav_settings_company.label': '31f34011020f6ce5',
  'apps.setup.navigation.nav_settings_mail.label': '724c0d1ef68d13dc',
  'apps.setup.navigation.nav_settings_sms.label': '70014932a8ceabd8',
  'apps.setup.navigation.nav_settings_branding.label': 'ec6e391065514b64',
  'apps.setup.navigation.nav_settings_auth.label': 'b843d0629b781763',
  'apps.setup.navigation.nav_settings_access_policy.label': '39a7cfb9a7cba125',
  'apps.setup.navigation.nav_settings_storage.label': 'a2fb526b03c9a9e5',
  'apps.setup.navigation.nav_settings_ai.label': '4fc9a84bea2bf0b0',
  'apps.setup.navigation.nav_settings_knowledge.label': '140348539a50d9d5',
  'apps.setup.navigation.nav_settings_lifecycle.label': 'b948a04afce8ba1c',
  'apps.setup.navigation.nav_recycle_bin.label': '2f5aefe2be221196',
  'apps.setup.navigation.nav_public_forms.label': '4592e97959994e86',
  'apps.setup.navigation.nav_notification_preferences.label': '8869f324c1bd545a',
  'apps.setup.navigation.nav_notification_templates.label': '9e270c87ef2578df',
  'apps.setup.navigation.nav_sessions.label': '673bde6e0c8a3ef9',
  'apps.setup.navigation.nav_audit_logs.label': 'b2fad40733012b18',
  'apps.setup.navigation.nav_notifications.label': '6cdb0d37e6bea5d0',
  'apps.setup.navigation.nav_notification_events.label': 'c6b63aaeb1aed3ae',
  'apps.setup.navigation.nav_webhooks.label': '8fdd81bc76459a6a',
  'apps.setup.navigation.nav_http_deliveries.label': '340f81dc6ea64987',
  'apps.setup.navigation.nav_datasources.label': '2f0648ce23158e6f',
  'apps.setup.navigation.nav_connector_credentials.label': '0504775224e05a81',
  'apps.setup.navigation.nav_connector_connections.label': '949e9a8fd25c3d57',
  'apps.setup.navigation.nav_slack.label': 'c3c9e181e8c74b22',
  'apps.setup.navigation.nav_oauth_apps.label': '1b26cce61a4c10eb',
  'apps.setup.navigation.nav_standard_unit_settings.label': '12782f7dd0f875f7',
  'apps.setup.navigation.nav_work_calendar_exceptions.label': '39a8569ad96c3b76',
  'apps.studio.label': '479a1bf587b5965e',
  'apps.studio.description': 'c026a5795933995d',
  'apps.studio.navigation.group_overview.label': 'eebdbe1cc7b59cdf',
  'apps.studio.navigation.nav_app_builder.label': '128446e7650210e7',
  'apps.studio.navigation.nav_metadata_directory.label': '87f99e3de29ec25f',
  'apps.studio.navigation.group_data_model.label': 'f7b1fa6f26b344e5',
  'apps.studio.navigation.nav_objects.label': '361008570f571b11',
  'apps.studio.navigation.group_ux.label': '32d21c81ff9312e2',
  'apps.studio.navigation.nav_apps.label': '699b367291abcbe6',
  'apps.studio.navigation.nav_views.label': 'e9c808e26b6a8d11',
  'apps.studio.navigation.nav_pages.label': 'cda91afda2acc4ab',
  'apps.studio.navigation.nav_dashboards.label': '6102d5e8e4bb4b7a',
  'apps.studio.navigation.nav_reports.label': 'f981f2f6d59fce84',
  'apps.studio.navigation.nav_datasets.label': '8491e1ea908b9b0d',
  'apps.studio.navigation.group_logic.label': '415c519f3ad330d7',
  'apps.studio.navigation.nav_actions.label': '7527654bedc9fdfc',
  'apps.studio.navigation.nav_hooks.label': '6fb7e3b7bc144f67',
  'apps.studio.navigation.group_automation.label': '1d5659130670f5f3',
  'apps.studio.navigation.nav_flows.label': '26f7b054faf636a2',
  'apps.studio.navigation.group_ai.label': '0227934c75e56686',
  'apps.studio.navigation.nav_agents.label': '5300d1df6736e399',
  'apps.studio.navigation.nav_tools.label': 'db86c97f27cd31ce',
  'apps.studio.navigation.nav_skills.label': 'eb2af90cd11bbd34',
  'apps.studio.navigation.group_developer.label': '59668ec5af5afb55',
  'apps.studio.navigation.nav_api_console.label': 'd90e508f1921e8d3',
  'apps.studio.navigation.nav_flow_runs.label': '0bdee1504c505862',
  'apps.studio.navigation.nav_integrations.label': 'edbd97d7f401a5b8',
  'apps.studio.navigation.group_integration.label': 'a1f2ddfb5c00c83a',
  'apps.studio.navigation.nav_email_templates.label': '3463bce831c833d5',
  'dashboards.system_overview.label': '574b2a4b7fb7f979',
  'dashboards.system_overview.description': '56dbd944c4b834da',
  'dashboards.system_overview.widgets.widget_total_users.title': 'cee2b388d39f4b4d',
  'dashboards.system_overview.widgets.widget_total_users.description': '54777631b0239fa1',
  'dashboards.system_overview.widgets.widget_organizations.title': '07488357631b973d',
  'dashboards.system_overview.widgets.widget_organizations.description': '4c8ffa2d407f4410',
  'dashboards.system_overview.widgets.widget_active_sessions.title': '05a759e3a230615e',
  'dashboards.system_overview.widgets.widget_active_sessions.description': '72335b16a1f8624e',
  'dashboards.system_overview.widgets.widget_packages_installed.title': 'ca0ce2bb712d83b3',
  'dashboards.system_overview.widgets.widget_packages_installed.description': '67c5558bf10fcb4d',
  'dashboards.system_overview.widgets.widget_login_events.title': 'c6475b3ee5d1efc1',
  'dashboards.system_overview.widgets.widget_login_events.description': '3c41545dbbd34f3c',
  'dashboards.system_overview.widgets.widget_config_changes.title': '4ca2f591d9440211',
  'dashboards.system_overview.widgets.widget_config_changes.description': '6be1d6643282e176',
  'dashboards.system_overview.widgets.widget_events_by_type.title': 'accefd73f7c4187d',
  'dashboards.system_overview.widgets.widget_events_by_type.description': '013308726e1bd2d3',
  'dashboards.system_overview.widgets.widget_events_by_user.title': '04d5cab03abee166',
  'dashboards.system_overview.widgets.widget_events_by_user.description': 'ee9e0d412f66fb4d',
  'dashboards.system_overview.widgets.widget_recent_events.title': '5fb9db734193fe37',
  'dashboards.system_overview.widgets.widget_recent_events.description': '5b9ce7479f6c178c',
  'dashboards.system_overview.globalFilters.created_at.label': 'dcba3619736cb533',
  'datasets.sys_user_metrics.measures.user_count.label': 'eee81f7307a66c40',
  'datasets.sys_user_metrics.measures.user_count.description': '51488331523a478a',
  'datasets.sys_organization_metrics.measures.org_count.label': '07488357631b973d',
  'datasets.sys_organization_metrics.measures.org_count.description': 'bccb13ceedcde9a6',
  'datasets.sys_session_metrics.measures.session_count.label': '673bde6e0c8a3ef9',
  'datasets.sys_session_metrics.measures.session_count.description': '2f16ee1a53845763',
  'datasets.sys_package_installation_metrics.measures.package_count.label': 'bd7a67c9d5b3ac44',
  'datasets.sys_package_installation_metrics.measures.package_count.description': 'a7df1b2983457515',
  'datasets.sys_audit_log_metrics.dimensions.action.label': 'a36bba313a7aa9ab',
  'datasets.sys_audit_log_metrics.dimensions.action.description': '427e65dc65d1ec06',
  'datasets.sys_audit_log_metrics.dimensions.user_id.label': '6c0d22a931e235bd',
  'datasets.sys_audit_log_metrics.dimensions.user_id.description': '6e107d34eb914730',
  'datasets.sys_audit_log_metrics.measures.event_count.label': '41e7c95aaa871569',
  'datasets.sys_audit_log_metrics.measures.event_count.description': '9d8081ef53838a60',
  'pages.cloud_connection_settings.label': '3a7caad0cb98e71d',
  'pages.cloud_connection_settings.description': 'f5cdd253e8ffef9f',
  'pages.connect_agent.label': 'a4542422fb5e8a68',
  'pages.connect_agent.description': 'f076e57e29cdaf36',
  'pages.sys_user_detail.label': '6c0d22a931e235bd',
  'pages.sys_organization_detail.label': '3e55836156e1c1de',
  'pages.workbench_home.label': 'fec13b43ea3d9405',
  'sharingRules.sys_task_assignee.label': '5d1bbea4b56fdced',
  'sharingRules.sys_task_assignee.description': '623f191265ba2e9c',
};
