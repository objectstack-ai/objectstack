// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ObjectStack Contracts
 * 
 * Core interface definitions following "Protocol First" principle.
 * All interfaces should be defined in @objectstack/spec to avoid circular dependencies.
 */

export * from './logger.js';
export * from './data-engine.js';
export * from './objectql-engine.js';
// The hook-facing slice of the engine: what `HookContext.api` is (#5945).
export * from './scoped-context.js';
export * from './data-driver.js';
export * from './http-server.js';
export * from './service-registry.js';
export * from './plugin-validator.js';
export * from './startup-orchestrator.js';
export * from './plugin-lifecycle-events.js';
export * from './schema-driver.js';
export * from './cache-service.js';
export * from './search-service.js';
export * from './queue-service.js';
export * from './notification-service.js';
export * from './storage-service.js';
export * from './metadata-service.js';
// The write→read round-trip cases every occupant of the `metadata` slot is
// checked against (#7223) — one table, a thin driver per implementation, the
// shape `data/filter-logic-conformance.ts` already uses for filter backends.
export * from './metadata-service-roundtrip-conformance.js';
export * from './auth-service.js';
export * from './automation-service.js';
export * from './flow-script-runner.js';
// The inbound-hook trigger's own slot (`trigger-api`), beside the automation
// service it registers its `api` trigger into (#22772).
export * from './trigger-api-service.js';
export * from './analytics-service.js';
export * from './realtime-service.js';
export * from './job-service.js';
export * from './ai-service.js';
export * from './llm-adapter.js';
export * from './i18n-service.js';
// './workflow-service.js' removed (#4451, v17): IWorkflowService had no
// implementation and no `getService('workflow')` call site anywhere
// (ADR-0115 Evidence 5); the slot retired with it.

// CoreServiceName → contract map (#4127). Lets a slot lookup return the slot's
// contract instead of `any`, so a call outside it is a compile error.
export * from './core-service-contracts.js';

// './export-service.js' (IExportService and its six types, including
// ScheduleExportInput) removed (#17158): the export-job API family it served had
// no route, no provider binding and no reader in any repo. The export that is
// served is the synchronous `GET /api/v1/data/:object/export` door.
export * from './email-service.js';
export * from './sms-service.js';
export * from './security-service.js';
export * from './sharing-service.js';
export * from './rls-membership-resolver.js';
// [ADR-0142 D1/D2] The ownership-queue service (registered as `ownership-queue`, never `queue`).
export * from './ownership-queue-service.js';
// [#48182] Who holds a position, by company (registered as `position-company-holders`).
export * from './position-company-holders-service.js';
// [ADR-0157 D1/D2] The working-calendar service (registered as `work-calendar`).
export * from './work-calendar-service.js';
// The settings of an app package, read for one organization (on the `settings` service).
export * from './app-settings-reader.js';
// The screen watermark's switch (registered as `screen-watermark`; the open edition registers none).
export * from './screen-watermark-service.js';
// [ADR-0117 D9] How many companies one organization may have (registered as `multi-company-gate`; the open edition registers none).
export * from './multi-company-gate.js';
export * from './file-download-control-service.js';
export * from './share-link-service.js';
// './report-service.js' (the saved-report contract and its seven types) removed
// (#20102): the saved-report stack it described had zero callers in any repo.
// Reports are `report` metadata (`ReportSchema`); an ad-hoc object query is a
// ListView.
export * from './approval-service.js';
export * from './webhook-service.js';
// [#36469] The comment doors' slot (`comments`), for the dispatcher's hosted door.
export * from './comment-doors-service.js';
// [#36506] The personal-view door's slot (`personal-views`) and the attachment
// doors served off `file-attachments`, for the dispatcher's hosted doors.
export * from './personal-view-doors-service.js';
// [#40893] The task and note doors' slot (`task-notes`), for the dispatcher's hosted doors.
export * from './task-note-doors-service.js';
// [#39920] The calendar subscription doors' slot (`calendar-feeds`), for the dispatcher's hosted doors.
export * from './calendar-feed-doors-service.js';
export * from './attachment-doors-service.js';
export * from './print-door-service.js';
export * from './package-service.js';
export * from './knowledge-service.js';
export * from './reranker.js';
export * from './knowledge-adapter.js';
export * from './embedder.js';
export * from './segmenter-service.js';

// Provisioning & Deployment
// './provisioning-service.js' (IProvisioningService) and './tenant-router.js'
// (ITenantRouter / ResolvedTenantContext) removed (#4739, v17): both
// contracts had zero implementations and zero call sites in any repo
// (objectstack / cloud / objectui) — declared-only fiction over the
// system-side provisioning family retired in the same change (#4535 C16).
// The living provisioning contract is the `Provision*` family — declared in
// `@objectstack/spec/cloud` until #16325, and since then in the cloud repo
// itself, beside the services that consume it (service-tenant).
export * from './schema-diff-service.js';
export * from './external-datasource-service.js';
export * from './deploy-pipeline-service.js';
export * from './app-lifecycle-service.js';
export * from './seed-loader-service.js';
export * from './seed-settlement.js';
export * from './crypto-provider.js';
// ADR-0154 D11 — the audit ledger's signing and export seams.
export * from './audit-checkpoint.js';
export * from './cluster-service.js';
// This server's cloud binding (cloud ADR-0008), registered as `cloud-binding`
// by cloud-connection and read by the hosted push relay sender (#29920).
export * from './cloud-binding-service.js';
// [ADR-0165 D3] The background agent run's hand-over, registered as
// `agent-run-dispatcher` by the host that runs agents and read by
// `@objectstack/trigger-record-change`'s agent record trigger.
export * from './agent-run-dispatcher.js';
// A host's advisories on a served metadata read, registered as
// `metadata-read-advisor` and folded into `_diagnostics.warnings` by
// `@objectstack/metadata-protocol`'s by-name, draft and layered reads.
export * from './metadata-read-advisor.js';
