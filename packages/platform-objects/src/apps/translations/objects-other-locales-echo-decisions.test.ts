// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #43554 — the DECISION LEDGER for the en-echoes of the `objects` bundle in the
// seven locales that had none: ar, de, fr, ko, pt-BR, ru, zh-Hant.
//
// An en-echo is not automatically a defect: a leaf that reads its English
// source may be an unauthored extractor fill, or it may be the right rendering
// for that locale. The two are byte-identical, so the distinction has to be
// RECORDED when someone looks. `objects-zh-cn-echo-decisions.test.ts` and its
// ja-JP and es-ES siblings keep that record for their locale; this file keeps it
// for the other seven, in one table, because most rows here are the same
// decision in several locales: a protocol name, a typed value, a bare ID.
//
// A row names the English text, the locales that keep it, the leaves it stands
// for and why it is right there. The same text is a row for one locale and a
// translation in another (`Status` in German, not in French), so a row says
// nothing about a locale it does not name.
//
// As in the sibling ledgers, this file does NOT assert that no OTHER leaf reads
// its `en` source: a new field arrives in every locale as a `--fill=default`
// copy, and widening that into a gate is a separate decision.
//
// ⛔ Do not add a row here to make a red go away. A row is a decision someone
// took about these leaves, and its reason has to be true of every one of them.

import { describe, it, expect } from 'vitest';

import { enObjects } from './en.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { arGeneratedSourceHashes } from './ar.source-hashes.generated.js';
import { deObjects } from './de.objects.generated.js';
import { deGeneratedSourceHashes } from './de.source-hashes.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { frGeneratedSourceHashes } from './fr.source-hashes.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { koGeneratedSourceHashes } from './ko.source-hashes.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ptBRGeneratedSourceHashes } from './pt-BR.source-hashes.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { ruGeneratedSourceHashes } from './ru.source-hashes.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { zhHantGeneratedSourceHashes } from './zh-Hant.source-hashes.generated.js';
import { hashSource } from './source-hash.js';

/** Every string leaf of a bundle, keyed by its dotted path. */
function flatten(node: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof node === 'string') {
    out.set(prefix, node);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

const EN = flatten(enObjects);

const LOCALES = {
  ar: { bundle: flatten(arObjects), hashes: arGeneratedSourceHashes },
  de: { bundle: flatten(deObjects), hashes: deGeneratedSourceHashes },
  fr: { bundle: flatten(frObjects), hashes: frGeneratedSourceHashes },
  ko: { bundle: flatten(koObjects), hashes: koGeneratedSourceHashes },
  'pt-BR': { bundle: flatten(ptBRObjects), hashes: ptBRGeneratedSourceHashes },
  ru: { bundle: flatten(ruObjects), hashes: ruGeneratedSourceHashes },
  'zh-Hant': { bundle: flatten(zhHantObjects), hashes: zhHantGeneratedSourceHashes },
} as const;

type Locale = keyof typeof LOCALES;
const ALL = Object.keys(LOCALES) as Locale[];

interface Kept {
  /** The `en` source the decision was taken against, held equal to the live bundle. */
  en: string;
  /** The locales that keep it. */
  locales: readonly Locale[];
  /** Why the English text is right in each of those locales. */
  why: string;
  /** Dotted leaf paths under `objects`. */
  leaves: readonly string[];
}

function kept(en: string, locales: readonly Locale[], why: string, leaves: readonly string[]): Kept {
  return { en, locales, why, leaves };
}

const BARE_ID =
  'The bare initialism ID, which these bundles keep verbatim inside every label that carries it (Paket-ID, ID du package, 패키지 ID, ID do pacote, ID пакета, 套件 ID). Arabic writes the word out (المعرّف), so ar is not named.';
const PROTOCOL_NAME =
  'The name of a protocol, a file format, a header or a tool, or an initialism, written the same way in every language; the texts beside it are authored and carry such names verbatim.';
const TYPED_VALUE =
  'A placeholder shows the literal value the admin types: an OIDC scope or claim name, or a SAML identifier, that the identity provider matches byte for byte. It is not prose.';
const DIALOG_CREDENTIAL =
  'The OAuth credential name an admin copies out of this one-time dialog. The same dialog family is authored with the name kept verbatim (我已儲存 Client Secret, 新的 Client Secret).';
const MAIL_HEADER =
  'A mail header name that mail clients in this language print as it is; the prose labels beside it on the same record are authored.';
const GERMAN_WORD =
  'German spells the word exactly as English (der Name, die Person, die Position, der Status, die Version, das System), so the German label and the English one are the same letters.';
const GERMAN_LOANWORD =
  'The loanword German uses, and the one this bundle already writes for the concept (die Cloud, Team-Zugriff, Token-Endpunkt, Einstellungs-Namespace, Backoff-Basis), so one term is not rendered two ways.';
const FRENCH_WORD =
  'French spells the word exactly as English (la session, la source, la note, la date, le volume, une action), so the French label and the English one are the same letters.';
const FRENCH_LOANWORD =
  'The loanword French uses for the concept as it is written here (le web, un workflow, le marketing, un package, un logo, un slug); this bundle also says ID du package.';
const PORTUGUESE_WORD =
  'Brazilian Portuguese spells the word exactly as English (o status, o volume, manual, global, local), so the Portuguese label and the English one are the same letters.';
const PORTUGUESE_LOANWORD =
  'The loanword Brazilian Portuguese uses for the concept as it is written here (a web, o workflow, o marketing, o token, o link, as tags, o app, o namespace, o slug).';

/** The objects whose record id is labelled with the bare initialism. */
const BARE_ID_OBJECTS = [
  'sys_oauth_application',
  'sys_oauth_access_token',
  'sys_oauth_refresh_token',
  'sys_oauth_consent',
  'sys_oauth_resource',
  'sys_oauth_client_resource',
  'sys_oauth_client_assertion',
  'sys_sso_provider',
  'sys_scim_connection_binding',
  'sys_scim_connection_credential',
  'sys_scim_group',
  'sys_scim_group_member',
  'sys_scim_identity_tombstone',
  'sys_scim_projection_grant',
  'sys_scim_subject',
  'sys_scim_user',
  'sys_idp_group_mapping',
  'sys_email_template',
  'sys_metadata',
  'sys_metadata_history',
  'sys_metadata_audit',
  'sys_metadata_commit',
  'sys_secret',
  'sys_setting_audit',
  'sys_platform_setting_audit',
  'sys_exchange_rate',
  'sys_unit',
  'sys_standard_unit_setting',
  'sys_work_calendar',
  'sys_work_calendar_exception',
  'sys_search_term',
  'sys_migration_journal',
  'sys_metadata_activation',
  'sys_trusted_key',
  'sys_recycle_bin',
  'sys_seed_landed_key',
];

const KEPT: readonly Kept[] = [
  // ── The bare initialism ─────────────────────────────────────────────────────
  kept('ID', ['de', 'fr', 'ko', 'pt-BR', 'ru', 'zh-Hant'], BARE_ID, BARE_ID_OBJECTS.map((object) => `${object}.fields.id.label`)),

  // ── Protocol, format and tool names ─────────────────────────────────────────
  kept('CSV', ALL, PROTOCOL_NAME, ['sys_user._actions.import_sso_users.params.csv.label']),
  kept('JWKS', ALL, PROTOCOL_NAME, ['sys_oauth_application.fields.jwks.label']),
  kept('JWKS URI', ALL, PROTOCOL_NAME, ['sys_oauth_application.fields.jwks_uri.label']),
  kept('IdP SSO URL', ['ko', 'zh-Hant'], PROTOCOL_NAME, [
    'sys_sso_provider._actions.register_saml_provider.params.entryPoint.label',
    'sys_sso_provider._actions.edit_saml_provider.params.entryPoint.label',
  ]),
  kept('Message-ID', ALL, PROTOCOL_NAME, [
    'sys_email.fields.message_id.label',
    'sys_identity_email.fields.message_id.label',
  ]),
  kept('cron', ['ar', 'de', 'fr', 'ko', 'pt-BR', 'ru'], PROTOCOL_NAME, ['sys_job.fields.schedule_type.options.cron']),
  kept('UI', ['ko', 'zh-Hant'], PROTOCOL_NAME, [
    'sys_setting_audit.fields.source.options.ui',
    'sys_platform_setting_audit.fields.source.options.ui',
  ]),
  kept('API', ALL, PROTOCOL_NAME, [
    'sys_setting_audit.fields.source.options.api',
    'sys_platform_setting_audit.fields.source.options.api',
  ]),

  // ── Values the admin types ──────────────────────────────────────────────────
  kept('openid email profile', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_sso_provider.params.scopes.placeholder',
    'sys_sso_provider._actions.edit_oidc_provider.params.scopes.placeholder',
  ]),
  kept('email', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_sso_provider.params.mapEmail.placeholder',
    'sys_sso_provider._actions.register_saml_provider.params.mapEmail.placeholder',
    'sys_sso_provider._actions.edit_sso_attribute_mapping.params.email.placeholder',
  ]),
  kept('name', ALL, TYPED_VALUE, ['sys_sso_provider._actions.register_sso_provider.params.mapName.placeholder']),
  kept('groups', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_sso_provider.params.mapGroups.placeholder',
    'sys_sso_provider._actions.register_saml_provider.params.mapGroups.placeholder',
    'sys_sso_provider._actions.edit_sso_groups_claim.params.groupsClaim.placeholder',
  ]),
  kept('urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_saml_provider.params.identifierFormat.placeholder',
  ]),
  kept('givenName', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_saml_provider.params.mapFirstName.placeholder',
    'sys_sso_provider._actions.edit_sso_attribute_mapping.params.firstName.placeholder',
  ]),
  kept('surname', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_saml_provider.params.mapLastName.placeholder',
    'sys_sso_provider._actions.edit_sso_attribute_mapping.params.lastName.placeholder',
  ]),
  kept('displayName', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_saml_provider.params.mapName.placeholder',
    'sys_sso_provider._actions.edit_sso_attribute_mapping.params.name.placeholder',
  ]),
  kept('http://schemas.microsoft.com/identity/claims/objectidentifier', ALL, TYPED_VALUE, [
    'sys_sso_provider._actions.register_saml_provider.params.mapAccountKey.placeholder',
  ]),

  // ── The one-time credential dialog ──────────────────────────────────────────
  kept('Client ID', ['zh-Hant'], DIALOG_CREDENTIAL, [
    'sys_oauth_application._actions.create_oauth_application.resultDialog.fields.client.client_id',
  ]),
  kept('Client Secret', ['zh-Hant'], DIALOG_CREDENTIAL, [
    'sys_oauth_application._actions.create_oauth_application.resultDialog.fields.client.client_secret',
  ]),

  // ── Mail header names ───────────────────────────────────────────────────────
  kept('Cc', ['de', 'fr', 'pt-BR'], MAIL_HEADER, [
    'sys_email.fields.cc_addresses.label',
    'sys_identity_email.fields.cc_addresses.label',
  ]),
  kept('Bcc', ['de'], MAIL_HEADER, [
    'sys_email.fields.bcc_addresses.label',
    'sys_identity_email.fields.bcc_addresses.label',
  ]),
  kept('Reply-To', ['fr', 'pt-BR'], MAIL_HEADER, [
    'sys_email.fields.reply_to.label',
    'sys_identity_email.fields.reply_to.label',
    'sys_email_template.fields.reply_to.label',
  ]),

  // ── German spells it this way ───────────────────────────────────────────────
  kept('Name', ['de'], GERMAN_WORD, [
    'sys_user.fields.name.label',
    'sys_user._actions.register_service_account.params.name.label',
    'sys_organization.fields.name.label',
    'sys_team.fields.name.label',
    'sys_business_unit.fields.name.label',
    'sys_api_key.fields.name.label',
    'sys_personal_view.fields.label.label',
    'sys_calendar_feed.fields.label.label',
    'sys_oauth_application.fields.name.label',
    'sys_oauth_resource.fields.name.label',
    'sys_email_template.fields.name.label',
    'sys_metadata.fields.name.label',
    'sys_metadata_activation.fields.name.label',
    'sys_metadata_history.fields.name.label',
    'sys_metadata_audit.fields.name.label',
    'sys_work_calendar.fields.name.label',
  ]),
  kept('Person', ['de'], GERMAN_WORD, ['sys_user.fields.principal_kind.options.human']),
  kept('Position', ['de'], GERMAN_WORD, [
    'sys_user._actions.create_user.params.position.label',
    'sys_user._actions.create_user.resultDialog.fields.positionLabel',
    'sys_user._actions.add_sso_user.params.positions.label',
  ]),
  kept('Status', ['de'], GERMAN_WORD, [
    'sys_invitation.fields.status.label',
    'sys_device_code.fields.status.label',
    'sys_email.fields.status.label',
    'sys_identity_email.fields.status.label',
    'sys_trusted_key.fields.status.label',
    'sys_job_run.fields.status.label',
    'sys_job_queue.fields.status.label',
    'sys_import_job.fields.status.label',
    'sys_task.fields.status.label',
  ]),
  kept('Cloud', ['de'], GERMAN_LOANWORD, ['sys_trusted_key.fields.source.options.cloud']),
  kept('Code', ['de'], GERMAN_WORD, [
    'sys_business_unit.fields.code.label',
    'sys_metadata_audit.fields.code.label',
    'sys_unit.fields.code.label',
    'sys_work_calendar.fields.code.label',
  ]),
  kept('Name / Host', ['de'], GERMAN_WORD, [
    'sys_sso_provider._actions.request_domain_verification.resultDialog.fields.dnsRecordName',
  ]),
  kept('Revision', ['de'], GERMAN_WORD, [
    'sys_scim_group.fields.revision.label',
    'sys_scim_subject.fields.revision.label',
  ]),
  kept('Info', ['de'], GERMAN_WORD, ['sys_notification.fields.severity.options.info']),
  kept('Version', ['de'], GERMAN_WORD, [
    'sys_metadata.fields.version.label',
    'sys_metadata_history.fields.version.label',
    'sys_secret.fields.version.label',
  ]),
  kept('Migration', ['de'], GERMAN_WORD, [
    'sys_setting_audit.fields.source.options.migration',
    'sys_platform_setting_audit.fields.source.options.migration',
  ]),
  kept('Import', ['de'], GERMAN_WORD, [
    'sys_setting_audit.fields.source.options.import',
    'sys_platform_setting_audit.fields.source.options.import',
    'sys_exchange_rate.fields.source.options.import',
  ]),
  kept('System', ['de'], GERMAN_WORD, [
    'sys_setting_audit.fields.source.options.system',
    'sys_platform_setting_audit.fields.source.options.system',
  ]),
  kept('Global', ['de'], GERMAN_WORD, ['sys_platform_setting_audit.fields.scope.options.global']),
  kept('Details (JSON)', ['de'], GERMAN_WORD, ['sys_migration.fields.details.label']),
  kept('Adapter', ['de'], GERMAN_WORD, ['sys_knowledge_sync_state.fields.adapter.label']),

  // ── Loanwords in German use ─────────────────────────────────────────────────
  kept('Slug', ['de'], GERMAN_LOANWORD, ['sys_organization.fields.slug.label']),
  kept('Logo', ['de'], GERMAN_LOANWORD, ['sys_organization.fields.logo.label']),
  kept('Branding', ['de'], GERMAN_LOANWORD, ['sys_organization._sections.branding.label']),
  kept('Team', ['de'], GERMAN_LOANWORD, [
    'sys_invitation.fields.team_id.label',
    'sys_team.label',
    'sys_team_member.fields.team_id.label',
  ]),
  kept('Teams', ['de'], GERMAN_LOANWORD, ['sys_team.pluralLabel']),
  kept('Web', ['de'], GERMAN_LOANWORD, [
    'sys_oauth_application._actions.create_oauth_application.params.type.options.web',
  ]),
  kept('Token', ['de'], GERMAN_LOANWORD, [
    'sys_oauth_access_token.fields.token.label',
    'sys_oauth_refresh_token.fields.token.label',
    'sys_scim_connection_credential._actions.mint_scim_credential.resultDialog.fields.token',
  ]),
  kept('Link', ['de'], GERMAN_LOANWORD, ['sys_notification._actions.send_in_app_message.params.link.label']),
  kept('Job', ['de'], GERMAN_LOANWORD, ['sys_job_run.fields.job_name.label']),
  kept('Backoff', ['de'], GERMAN_LOANWORD, ['sys_job_queue.fields.backoff_type.label']),
  kept('Namespace', ['de'], GERMAN_LOANWORD, [
    'sys_metadata.fields.namespace.label',
    'sys_setting.fields.namespace.label',
    'sys_platform_setting.fields.namespace.label',
    'sys_secret.fields.namespace.label',
    'sys_setting_audit.fields.namespace.label',
    'sys_platform_setting_audit.fields.namespace.label',
  ]),
  kept('Tags', ['de'], GERMAN_LOANWORD, ['sys_metadata.fields.tags.label']),
  kept('App', ['de'], GERMAN_LOANWORD, ['sys_exchange_rate.fields.source.options.app']),

  // ── French spells it this way ───────────────────────────────────────────────
  kept('Session', ['fr'], FRENCH_WORD, [
    'sys_session.label',
    'sys_oauth_access_token.fields.session_id.label',
    'sys_oauth_refresh_token.fields.session_id.label',
  ]),
  kept('Sessions', ['fr'], FRENCH_WORD, ['sys_session.pluralLabel']),
  kept('Configuration', ['fr'], FRENCH_WORD, ['sys_organization._sections.configuration.label']),
  kept('Invitation', ['fr'], FRENCH_WORD, ['sys_invitation.label']),
  kept('Invitations', ['fr'], FRENCH_WORD, ['sys_invitation.pluralLabel']),
  kept('Code', ['fr'], FRENCH_WORD, [
    'sys_business_unit.fields.code.label',
    'sys_metadata_audit.fields.code.label',
    'sys_unit.fields.code.label',
    'sys_work_calendar.fields.code.label',
  ]),
  kept('Division', ['fr'], FRENCH_WORD, ['sys_business_unit.fields.kind.options.division']),
  kept('Active', ['fr'], FRENCH_WORD, [
    'sys_business_unit.fields.active.label',
    'sys_job.fields.active.label',
    'sys_trusted_key.fields.status.options.active',
  ]),
  kept('Secret', ['fr'], FRENCH_WORD, ['sys_two_factor.fields.secret.label', 'sys_secret.label']),
  kept('Contacts', ['fr'], FRENCH_WORD, ['sys_oauth_application.fields.contacts.label']),
  kept('Native', ['fr'], FRENCH_WORD, [
    'sys_oauth_application._actions.create_oauth_application.params.type.options.native',
  ]),
  kept('Confirmation', ['fr'], FRENCH_WORD, [
    'sys_oauth_access_token.fields.confirmation.label',
    'sys_oauth_refresh_token.fields.confirmation.label',
  ]),
  kept('Description', ['fr'], FRENCH_WORD, [
    'sys_attachment.fields.description.label',
    'sys_email_template.fields.description.label',
    'sys_task.fields.description.label',
  ]),
  kept('notification', ['fr'], FRENCH_WORD, ['sys_email_template.fields.category.options.notification']),
  kept('Variables (JSON)', ['fr'], FRENCH_WORD, ['sys_email_template.fields.variables_json.label']),
  kept('Expression', ['fr'], FRENCH_WORD, ['sys_job.fields.schedule_expression.label']),
  kept('Version', ['fr'], FRENCH_WORD, [
    'sys_metadata.fields.version.label',
    'sys_metadata_history.fields.version.label',
    'sys_secret.fields.version.label',
  ]),
  kept('Source', ['fr'], FRENCH_WORD, [
    'sys_metadata.fields.source.label',
    'sys_metadata_history.fields.source.label',
    'sys_metadata_audit.fields.source.label',
    'sys_setting_audit.fields.source.label',
    'sys_platform_setting_audit.fields.source.label',
    'sys_exchange_rate.fields.source.label',
    'sys_trusted_key.fields.source.label',
    'sys_knowledge_sync_state.fields.source.label',
  ]),
  kept('migration', ['fr'], FRENCH_WORD, ['sys_metadata.fields.source.options.migration']),
  kept('Note', ['fr'], FRENCH_WORD, [
    'sys_metadata_audit.fields.note.label',
    'sys_work_calendar_exception.fields.note.label',
    'sys_search_term.fields.note.label',
    'sys_search_term._actions.preview_terms.resultDialog.fields.note',
    'sys_search_term._actions.add_stop_word.resultDialog.fields.note',
    'sys_note.label',
  ]),
  kept('Secrets', ['fr'], FRENCH_WORD, ['sys_secret.pluralLabel']),
  kept('Action', ['fr'], FRENCH_WORD, [
    'sys_setting_audit.fields.action.label',
    'sys_platform_setting_audit.fields.action.label',
  ]),
  kept('Migration', ['fr'], FRENCH_WORD, [
    'sys_setting_audit.fields.source.options.migration',
    'sys_platform_setting_audit.fields.source.options.migration',
  ]),
  kept('Import', ['fr'], FRENCH_WORD, [
    'sys_setting_audit.fields.source.options.import',
    'sys_platform_setting_audit.fields.source.options.import',
    'sys_exchange_rate.fields.source.options.import',
  ]),
  kept('Global', ['fr'], FRENCH_WORD, ['sys_platform_setting_audit.fields.scope.options.global']),
  kept('Volume', ['fr'], FRENCH_WORD, ['sys_unit.fields.dimension.options.volume']),
  kept('Date', ['fr'], FRENCH_WORD, ['sys_work_calendar_exception.fields.date.label']),
  kept('Question', ['fr'], FRENCH_WORD, [
    'sys_search_term._actions.preview_terms.params.question.label',
    'sys_search_term._actions.add_stop_word.params.question.label',
  ]),
  kept('Notes', ['fr'], FRENCH_WORD, ['sys_note.pluralLabel']),

  // ── Loanwords in French use ─────────────────────────────────────────────────
  kept('Slug', ['fr'], FRENCH_LOANWORD, ['sys_organization.fields.slug.label']),
  kept('Logo', ['fr'], FRENCH_LOANWORD, ['sys_organization.fields.logo.label']),
  kept('web', ['fr'], FRENCH_LOANWORD, ['sys_oauth_application.fields.type.options.web']),
  kept('Web', ['fr'], FRENCH_LOANWORD, [
    'sys_oauth_application._actions.create_oauth_application.params.type.options.web',
  ]),
  kept('workflow', ['fr'], FRENCH_LOANWORD, ['sys_email_template.fields.category.options.workflow']),
  kept('marketing', ['fr'], FRENCH_LOANWORD, ['sys_email_template.fields.category.options.marketing']),
  kept('package', ['fr'], FRENCH_LOANWORD, [
    'sys_email_template.fields.managed_by.options.package',
    'sys_metadata.fields.managed_by.options.package',
  ]),

  // ── Portuguese spells it this way ───────────────────────────────────────────
  kept('Status', ['pt-BR'], PORTUGUESE_WORD, [
    'sys_invitation.fields.status.label',
    'sys_device_code.fields.status.label',
    'sys_email.fields.status.label',
    'sys_identity_email.fields.status.label',
    'sys_trusted_key.fields.status.label',
    'sys_job_run.fields.status.label',
    'sys_job_queue.fields.status.label',
    'sys_import_job.fields.status.label',
    'sys_task.fields.status.label',
  ]),
  kept('Local', ['pt-BR'], PORTUGUESE_WORD, ['sys_trusted_key.fields.source.options.local']),
  kept('manual', ['pt-BR'], PORTUGUESE_WORD, ['sys_job_run.fields.trigger.options.manual']),
  kept('Global', ['pt-BR'], PORTUGUESE_WORD, ['sys_platform_setting_audit.fields.scope.options.global']),
  kept('Manual', ['pt-BR'], PORTUGUESE_WORD, ['sys_exchange_rate.fields.source.options.manual']),
  kept('Volume', ['pt-BR'], PORTUGUESE_WORD, ['sys_unit.fields.dimension.options.volume']),

  // ── Loanwords in Portuguese use ─────────────────────────────────────────────
  kept('Slug', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_organization.fields.slug.label']),
  kept('web', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_oauth_application.fields.type.options.web']),
  kept('Web', ['pt-BR'], PORTUGUESE_LOANWORD, [
    'sys_oauth_application._actions.create_oauth_application.params.type.options.web',
  ]),
  kept('Token', ['pt-BR'], PORTUGUESE_LOANWORD, [
    'sys_oauth_access_token.fields.token.label',
    'sys_oauth_refresh_token.fields.token.label',
    'sys_scim_connection_credential._actions.mint_scim_credential.resultDialog.fields.token',
  ]),
  kept('Link', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_notification._actions.send_in_app_message.params.link.label']),
  kept('workflow', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_email_template.fields.category.options.workflow']),
  kept('marketing', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_email_template.fields.category.options.marketing']),
  kept('Namespace', ['pt-BR'], PORTUGUESE_LOANWORD, [
    'sys_metadata.fields.namespace.label',
    'sys_setting.fields.namespace.label',
    'sys_platform_setting.fields.namespace.label',
    'sys_secret.fields.namespace.label',
    'sys_setting_audit.fields.namespace.label',
    'sys_platform_setting_audit.fields.namespace.label',
  ]),
  kept('Tags', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_metadata.fields.tags.label']),
  kept('App', ['pt-BR'], PORTUGUESE_LOANWORD, ['sys_exchange_rate.fields.source.options.app']),
];

/**
 * One leaf per kind of text the card found in English (a button, a question, a
 * refusal, an empty state, an ordinary label), then one help text or description
 * per object, pinned translated in all seven.
 */
const TRANSLATED: readonly string[] = [
  'sys_user._actions.remove_sso_user.label',
  'sys_user._actions.remove_sso_user.confirmText',
  'sys_calendar_feed.label',
  'sys_calendar_feed._views.mine.emptyState.title',
  'sys_calendar_feed._actions.reset_calendar_feed.confirmText',
  'sys_sso_provider.fields.sign_out_of_idp.label',
  'sys_metadata_commit.label',
  'sys_unit.label',
  'sys_unit._validations.unit_code_immutable.message',
  'sys_standard_unit_setting._views.all_settings.emptyState.message',
  'sys_calendar_feed.fields.token_hash.help',
  'sys_sso_provider._actions.register_saml_provider.params.logoutUrl.helpText',
  'sys_email_template.fields.package_id.help',
  'sys_metadata_commit.description',
  'sys_unit.fields.ratio.help',
  'sys_standard_unit_setting.fields.code.help',
  'sys_identity_email.label',
  'sys_identity_email.description',
  'sys_migration_journal.label',
  'sys_metadata_activation.label',
  'sys_trusted_key.label',
  'sys_trusted_key.fields.fingerprint.help',
  'sys_lifecycle_state.label',
  'sys_recycle_bin.label',
  'sys_seed_landed_key.label',
];

/** Every (locale, leaf) pair the ledger decides. */
const DECIDED = KEPT.flatMap((row) =>
  row.locales.flatMap((locale) => row.leaves.map((path) => ({ locale, path, en: row.en }))),
);

describe('#43554 — the ledger itself (controls before verdicts)', () => {
  it('is the size it claims, per locale, and decides no leaf twice', () => {
    const counts = Object.fromEntries(ALL.map((l) => [l, DECIDED.filter((d) => d.locale === l).length]));
    expect(counts).toEqual({ ar: 25, de: 138, fr: 133, ko: 65, 'pt-BR': 97, ru: 61, 'zh-Hant': 66 });
    expect(new Set(DECIDED.map((d) => `${d.locale} ${d.path}`)).size).toBe(DECIDED.length);
  });

  it('every row is pinned to the live `en` source it was decided against, and says why', () => {
    for (const row of KEPT) {
      expect(row.why.length, `${row.en} records no reason`).toBeGreaterThan(40);
      expect(row.locales.length, `${row.en} names no locale`).toBeGreaterThan(0);
      for (const path of row.leaves) {
        expect(EN.get(path), `en ${path} moved — re-judge the decision, do not refresh this row`).toBe(row.en);
      }
    }
  });
});

describe('#43554 — the catalogs hold what the ledger decided', () => {
  it.each(ALL)('%s keeps the English text on every declared leaf, recorded as a copy of its CURRENT source', (locale) => {
    const { bundle, hashes } = LOCALES[locale];
    // Lit — the table really loaded.
    expect(Object.keys(hashes).length).toBeGreaterThan(0);
    for (const d of DECIDED.filter((row) => row.locale === locale)) {
      expect(bundle.get(d.path), `${locale} ${d.path} is a declared echo and must stay the en source`).toBe(d.en);
      expect(hashes[`objects.${d.path}`], `${locale} ${d.path} is a declared echo with no provenance row`).toBe(
        hashSource(d.en),
      );
    }
  });

  it.each(ALL)('%s reads its own words where the card found English, with no provenance row left', (locale) => {
    const { bundle, hashes } = LOCALES[locale];
    for (const path of TRANSLATED) {
      expect(EN.get(path), `en ${path} is gone`).toBeTypeOf('string');
      expect(bundle.get(path), `${locale} ${path} is missing`).toBeTypeOf('string');
      expect(bundle.get(path), `${locale} ${path} reads its en source again`).not.toBe(EN.get(path));
      expect(hashes[`objects.${path}`], `${locale} ${path} is still recorded as an extractor fill`).toBeUndefined();
    }
  });
});
