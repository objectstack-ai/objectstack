// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Public entrypoint for `@objectstack/service-settings`.
 * See ADR-0007 and `README.md`.
 */

export { SettingsService } from './settings-service.js';
// The settings lane of the cluster bridge: a write on one replica reaches every
// replica's `settings:changed` subscribers (an address on the wire, never a value).
export {
  SETTINGS_CHANGE_CLUSTER_CHANNEL,
  type ClusterSettingsChangePayload,
} from './settings-cluster-channel.js';
export {
  type CryptoAdapter,
  NoopCryptoAdapter,
  // #8026 — the predicate the write path asks before it agrees to hold a
  // declared-secret value. Published with the interface it reads: an adapter
  // author needs to be able to check their own `confidential` declaration the
  // same way the service does, rather than re-deriving the two-arm rule.
  providesConfidentiality,
} from './crypto-adapter.js';
// Default, KMS-free ICryptoProvider. AES-256-GCM keyed off `OS_SECRET_KEY`
// (production) or a persisted dev key; fails loud in production rather than
// silently minting an ephemeral key. Hosts swap in a KMS/Vault provider for
// managed custody. Exported so other subsystems (e.g. the runtime-UI
// datasource secret binder) can reuse the same wrapping. `InMemoryCryptoProvider`
// remains a deprecated alias for backward compatibility.
export {
  LocalCryptoProvider,
  InMemoryCryptoProvider,
  type LocalCryptoProviderOptions,
  type CryptoMode,
  type KeySource,
  // ADR-0128 §4.2 — the provider's own reading of which AAD derivation sealed a
  // stored ciphertext, read off its marker without opening it. Published so
  // `os secret rewrap` classifies rows with this grammar, not a restated one.
  ciphertextDerivationStatus,
  type CiphertextDerivationStatus,
  // #29934 — the one key-file answer `os dev` and `os start` both hand their
  // `serve` child, on the channel the provider's file tier reads.
  resolvePersistedKeyFile,
  type PersistedKeyFile,
  KEY_FILE_CHANNEL_ENV,
  // When those two files hold different keys, the process that opens the
  // database rules between them by trial-opening its newest stored secrets, or refuses.
  KEY_FILE_CANDIDATE_CHANNEL_ENV,
  chooseKeyFileByTrialOpen,
  settleKeyFileChannel,
  storedSecretReaderOverEngine,
  deferredLocalCryptoProvider,
  DataKeyOpensNothingError,
  type KeyFileChoice,
  type StoredSecretReader,
  type StoredSecretSample,
  type DeferredLocalCryptoProvider,
} from './local-crypto-provider.js';
export {
  type SettingsActionHandler,
  // What the running deployment declares for a key while nothing is stored (ADR-0007 rung 4).
  type SettingsDeclaredDefault,
  type SettingsLiveStatus,
  type SettingsLiveStatusProvider,
  type SettingsLiveValue,
  // The options a select key serves from the running system, not its manifest.
  type SettingsOptionSource,
  type SettingsOptionSourceAnswer,
  type SettingsServedOption,
  // ADR-0144 D4 — the write-side rule a package registers on one key.
  type SettingsWritePredicate,
  type SettingsWritePredicateInput,
  type SettingsWriteRefusal,
  type SettingsDisplayOptions,
  type SettingsWriteOptions,
  type SettingsWritePredicateOptions,
  SETTINGS_LIVE_STATUS_BANNER_ID,
  type SettingsAuditSink,
  type SettingsContext,
  type SettingsRequestTransport,
  type SettingsDiagnosticsLogger,
  type SettingsEngine,
  type SettingsRow,
  type SettingsServiceOptions,
  envKeyOf,
  // #8026 — thrown when a declared-encrypted write has nothing able to encrypt
  // it. Exported so an in-process caller can branch on the refusal (there is no
  // dedicated wire code for it yet; see the class doc).
  SettingsCryptoUnavailableError,
  // The pre-bind write refusal. Exported for the same reason: an in-process
  // caller that runs during boot branches on `code` to tell "too early"
  // apart from "locked" / "invalid", and the class carries the 503 itself
  // because no HTTP door can reach it (see the class doc).
  SettingsEngineNotBoundError,
  SettingsLockedError,
  SettingsValidationError,
  UnknownKeyError,
  UnknownNamespaceError,
} from './settings-service.types.js';
// The cloud-managed write refusal: on a hosted process (`OS_CLOUD_MANAGED=1`)
// `setMany` refuses a write naming a platform-managed key, for the trusted
// in-process caller too. Exported with the other refusals so that caller can
// branch with `instanceof` and read `details.managedBy`, not match `err.name`.
export {
  SettingsCloudManagedError,
  type SettingsCloudManagedDetails,
} from './cloud-managed-settings.js';
export {
  evaluateVisibility,
  referencedKeys,
  // #7169 — the `${…}` / envelope unwrapper. Published alongside the evaluator
  // because a caller that now REFUSES an unparseable predicate has to be able
  // to quote the source it refused, and re-deriving the unwrap in the consumer
  // is how the two spellings drift apart.
  visibilitySource,
  VisibilityParseError,
} from './visibility-eval.js';
export {
  SettingsServicePlugin,
  type SettingsServicePluginOptions,
  // #8145 — the settings-shaped ledger writer, published alongside the generic
  // sink below so a host that binds its own engine can wire BOTH halves of the
  // dual write rather than half of it.
  buildSettingAuditWriter,
} from './settings-service-plugin.js';
// #8145 — the `sys_audit_log` `config_change` sink the plugin wires. Published
// because a host that binds its own engine (control-plane mocks, embedded
// runtimes) has to be able to get the SAME ledger row rather than re-deriving
// its shape; the action value and target-object constants travel with it for the
// same reason a pin must not spell them by hand. [#25249] Such a host with no
// organization object declares it (`bindEngine`'s `organization` extra answering
// `no-organization-object`); left out, a tenant-rung read or write by a caller naming
// none is refused as organization-less, or raises `AuthzStoreUnavailableError`
// naming `sys_organization`.
export {
  buildConfigChangeAuditSink,
  CONFIG_CHANGE_ACTION,
  CONFIG_CHANGE_OBJECT_NAME,
  CONFIG_CHANGE_GLOBAL_OBJECT_NAME,
} from './config-change-audit.js';
export {
  registerSettingsRoutes,
  type SettingsRoutesOptions,
} from './settings-routes.js';
// #7522 — the REST read mask for encrypted settings, plus the two halves of the
// boundary it defines. Published because a client has to be able to RECOGNISE a
// masked read: the console renders "configured" from it and echoes it back
// unchanged on save, and comparing against a string hard-coded in the console is
// exactly the drift this export prevents. The SERVICE layer is unaffected — it
// still hands real plaintext to in-process consumers; see the module header.
export {
  SETTINGS_SECRET_MASK,
  redactSecretValues,
  dropEchoedSecretMasks,
} from './settings-secret-redaction.js';
// #8103 — REPORT-ONLY classification of `sys_secret` rows against the settings
// subsystem's references. Published because the operator-facing vehicle for it
// (admin command / opt-in script) is still an open maintainer decision and will
// live outside this package; the classifier is the part that is safe to settle
// now. ⛔ Contains no deletion and must not grow one — and note the verdict
// vocabulary's third value: `sys_secret` has three producers, so "unreferenced
// by `sys_setting`" is NOT "unreferenced". See the module header.
export {
  classifySysSecretRows,
  collectEncryptedSpecifierRefs,
  isSecretHandle,
  SECRET_HANDLE_PREFIX,
  type ClassifiedSecretRow,
  type EncryptedSpecifierRef,
  type SecretRowSnapshot,
  type SecretRowVerdict,
  type SettingRowSnapshot,
  type SysSecretOrphanReport,
} from './sys-secret-orphan-report.js';
export {
  settingsObjects,
  settingsPluginManifestHeader,
  SETTINGS_PLUGIN_ID,
  SETTINGS_PLUGIN_VERSION,
} from './manifest.js';

// Reference manifests (mail / branding / storage) and the
// convenience aggregate. Hosts can pass `builtinSettingsManifests`
// directly to `new SettingsServicePlugin({ manifests })`.
export {
  builtinSettingsManifests,
  brandingSettingsManifest,
  mailSettingsManifest,
  mailTestActionHandler,
  smsSettingsManifest,
  smsTestActionHandler,
  storageSettingsManifest,
  storageTestActionHandler,
  // What `@objectstack/service-knowledge` contributes when it is mounted —
  // never registered by default (`builtinSettingsManifests`).
  knowledgeSettingsManifest,
  aiSettingsManifest,
  aiEmbedderSettingsSpecifiers,
  withAiEmbedderSection,
  aiTestEmbedderActionHandler,
  // The `ai` model configuration — the providers that are on, their models,
  // the default and structured-output models — as the AI runtime reads it,
  // and the save rule that keeps the chosen models among them.
  AI_PROVIDERS,
  resolveAiModelConfiguration,
  aiModelRuleBreaches,
  parseAiModelList,
  registerAiModelRules,
  type AiProviderId,
  type AiProviderModels,
  type AiModelChoice,
  type AiModelConfiguration,
  type AiModelRule,
  type AiModelRuleBreach,
} from './manifests/index.js';

// Re-export the spec types for convenience so plugin authors only need
// one import.
export type {
  SettingsManifest,
  ResolvedSettingValue,
  SettingsNamespacePayload,
  SettingsActionResult,
  SpecifierScope,
} from '@objectstack/spec/system';

// Built-in translations (en / zh-CN / ja-JP) for the reference manifests.
// Hosts merge `settingsBuiltinTranslations` into their i18next resource tree
// so SettingsView resolves labels via `<ns>.settings.<namespace>.…`.
export {
  settingsBuiltinTranslations,
  en as settingsTranslationsEn,
  zhCN as settingsTranslationsZhCN,
  jaJP as settingsTranslationsJaJP,
} from './translations/index.js';
// The branding logo door — the one anonymous read of an uploaded logo.
export {
  BRANDING_LOGO_DOOR_PATH,
  BRANDING_LOGO_ADDRESS_SERVICE,
  brandingLogoPublicAddress,
  registerBrandingLogoDoor,
} from './branding-logo-door.js';
export type { BrandingLogoAddressService, BrandingLogoDoorOptions, BrandingLogoImageReader, SavedBrandingLogo } from './branding-logo-door.js';
