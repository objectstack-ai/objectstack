// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The CLOSED list of the ways records are read or written, as data
// (record-ways-by-company-44098.dogfood.test.ts asks them; ADR-0117 D6 and D7,
// the notes of 2026-12-27).
//
// Every mounted route, every MCP tool, every domain of the raw dispatcher and
// every kind of declared endpoint stands here under ONE of three verdicts:
//
//   asked           it answers or writes records, or something counted from
//                   them, and the test asks it with two companies;
//   not-by-company  it answers or writes records, and the company of a record
//                   does not decide it today. `why` says what does;
//   no-records      it answers no record of an object and writes none.
//
// There is no fourth bucket. A door nobody wrote down turns the test red, and so
// does a line whose door is gone. Four lines are patterns, because the router
// registers them so: `/auth/*`, behind which the vendor's sign-in answers, and
// `/*`, `/ai/*` and `/share-links/*`, behind which nothing answers records here.
// A door of the vendor's that is new behind `/auth/*` is therefore not seen.
//
// The audit log as an object has no door of its own and so no line. Its rows are
// read through the data doors: a row about a record by who reads that record, and
// every row by a holder of `view_all_audit_log`, whom the note under ADR-0117 D6
// does not narrow by company. The changes of ONE record have a door, `/:id/history`
// (#48394), and it is asked: it answers who reads that record.
//
// ── A new door ──────────────────────────────────────────────────────────────
//
// If it answers or writes records: put it under `asked` AND give it a line in
// the test. The test proves that each `asked` door was really gone through, so
// the word alone does not turn it green. If a door is not asked yet for a
// reason that belongs in no public text, its line says "asked separately".
//
// ⛔ `not-by-company` is not the way out of a red run. It holds what the note
// under ADR-0117 D6 names («这一轮不按公司算的»), what a person holds as a link
// or was sent, what a grant over another object opens, and what an administrator
// does to whole objects. The company is written on a record, and no wall stands
// between the companies of an organization; these lines say where the difference
// shows.

export type Verdict = 'asked' | 'not-by-company' | 'no-records';

interface Family {
  readonly verdict: Verdict;
  readonly why: string;
  /** What the paths below start with. */
  readonly under: string;
  /** `METHOD[,METHOD] /path`, apart by two blanks or a line. A method alone is `under` itself. */
  readonly doors: string;
}

const NOTE = 'the note of 2026-12-27 under ADR-0117 D6';

/** Routes, by the pattern the router registered. */
export const ROUTES: readonly Family[] = [
  // ── Asked ─────────────────────────────────────────────────────────────────
  {
    verdict: 'asked', why: 'the data doors', under: '/api/v1/data/:object',
    doors: `
      GET,POST  GET,PATCH,DELETE /:id  POST /query  POST /batch  POST /createMany  POST /updateMany  POST /deleteMany
      GET,POST /export  POST /import  POST /import/jobs  POST /:id/page  POST /:id/clone
      GET /:id/lock  POST /locks  GET /:id/field-access  GET /:id/history  GET,POST /:id/shares  DELETE /:id/shares/:shareId
      POST /:id/change-owner  POST /change-owner
      POST /move-company  POST /move-company/preview  POST /move-company/default`,
  },
  {
    verdict: 'asked', why: 'an import runs on after the request, and is undone record by record', under: '/api/v1/data/import/jobs',
    doors: 'GET /:jobId  GET /:jobId/results  POST /:jobId/undo',
  },
  {
    verdict: 'asked', why: 'counts, sums and lists over the records', under: '/api/v1',
    doors: `
      GET /search  POST /batch  POST /analytics/query  POST /analytics/dataset/query  POST /analytics/dataset/query/batch
      POST /data/sys_business_unit/company-change/preview  GET /security/users/:id/assigned-work  POST /security/users/:id/assigned-work/transfer
      GET,POST /security/explain  GET /approvals/records/:object/:recordId/lock  POST /approvals/records/:object/locks`,
  },
  {
    verdict: 'asked', why: 'a record in another form, or what hangs on it', under: '/api/v1',
    doors: `
      POST /print/records  GET,POST /share-links  DELETE /share-links/:idOrToken  GET /share-links/:token/resolve
      POST /calendar-feeds  GET /calendar-feeds/:token/calendar.ics
      POST /comments/threads/query  PUT /comments/:id/resolution
      GET /attachments/:id/versions  POST /attachments/:id/versions/:number/restore
      GET /storage/files/:fileId  GET /storage/files/:fileId/url  GET /storage/files/:fileId/preview  GET /storage/files/:fileId/preview/url
      GET /storage/files/:fileId/watermarked
      POST /storage/upload/complete  PUT /storage/upload-links/:token`,
  },
  {
    verdict: 'asked', why: 'the record an action starts on is read as the person. Its body then runs as the system, and what it shows is the app\'s to decide (ui/actions.mdx)', under: '/api/v1/actions',
    doors: 'POST /:object/:action/:recordId  POST /:ns/:object/:action/:recordId  POST /:object/:action',
  },
  {
    verdict: 'asked', why: 'which flows a save of this record would start, told to who reads the record', under: '/api/v1/automation',
    doors: 'POST /_record-starts',
  },
  {
    verdict: 'asked', why: 'tools and flows that run as the person, and show them records. A flow that is declared to run as the system goes by no company', under: '/api/v1',
    doors: `
      POST /mcp
      POST /automation/:name/trigger  POST /automation/trigger/:name  POST /automation/:ns/:name/trigger  POST /automation/trigger/:ns/:name
      POST /automation/:name/runs/:runId/resume  POST /automation/:ns/:name/runs/:runId/resume
      GET /automation/:name/runs/:runId/screen  GET /automation/:ns/:name/runs/:runId/screen`,
  },

  // ── Not by company ────────────────────────────────────────────────────────
  {
    verdict: 'not-by-company', why: `the rights over the recycle bin hold in the whole organization for now (${NOTE}; ruling record 8116223788, item 4)`, under: '/api/v1/data',
    doors: 'GET /recycle-bin  GET,DELETE /:object/recycle-bin  DELETE /:object/recycle-bin/:entryId  POST /:object/recycle-bin/:entryId/restore',
  },
  {
    verdict: 'not-by-company', why: `a request is opened by a part in it (who sent it, who is asked, who has acted), or by the right to act for the one who is asked, which is not narrowed by company (${NOTE}). Whom a post leads to does go by company: approval-approvers-by-company-44096`, under: '/api/v1/approvals',
    doors: `
      GET,POST /act  GET /requests  GET /requests/:id  GET /requests/:id/actions  POST /requests/:id/approve  POST /requests/:id/reject
      POST /requests/:id/comment  POST /requests/:id/reassign  POST /requests/:id/recall  POST /requests/:id/remind
      POST /requests/:id/request-info  POST /requests/:id/resubmit  POST /requests/:id/revise`,
  },
  {
    verdict: 'not-by-company', why: `a sharing rule is managed for the whole organization (${NOTE}). Whom a rule reaches is asked`, under: '/api/v1/sharing',
    doors: 'GET,POST /rules  GET,DELETE /rules/:idOrName  POST /rules/:idOrName/evaluate  GET /shareable-objects',
  },
  {
    verdict: 'not-by-company', why: `a webhook sends as the system, to where an administrator said; the right to set one up is not narrowed by company (${NOTE})`, under: '/api/v1',
    doors: 'POST /webhooks/redeliver  POST /webhooks/test  POST /security/_activation/webhook/:ns/:name',
  },
  {
    verdict: 'not-by-company', why: `the caller is a signature, or an operator who starts a job, and the work runs as the system (${NOTE})`, under: '/api/v1',
    doors: `
      POST /automation/hooks/:flowName/:hookId  POST /automation/hooks/:ns/:flowName/:hookId
      POST /automation/_sync-run  POST /automation/_sync-purge  POST /jobs/run-again`,
  },
  {
    verdict: 'not-by-company', why: `an action on no object takes no record. Its body runs as the system, and what it answers is the app's (${NOTE})`, under: '/api/v1/actions',
    doors: 'POST //:action',
  },
  {
    verdict: 'not-by-company', why: 'the log of automation runs is opened by the read grant of that log, not by the records a run touched. That grant goes to people who may see the data of all companies', under: '/api/v1/automation',
    doors: 'GET /:name/runs  GET /:name/runs/:runId  GET /:ns/:name/runs  GET /:ns/:name/runs/:runId',
  },
  {
    verdict: 'not-by-company', why: 'to end a run, or to put back the pause it lost, is for the platform administrator alone, whatever grant another person holds', under: '/api/v1/automation',
    doors: 'POST /:name/runs/:runId/cancel  POST /:ns/:name/runs/:runId/cancel  POST /:name/runs/:runId/restore-suspension  POST /:ns/:name/runs/:runId/restore-suspension',
  },
  {
    verdict: 'not-by-company', why: 'the log of imports is opened by the read grant of that log, and who reads a job there may stop it. What a job wrote is asked', under: '/api/v1/data/import/jobs',
    doors: 'GET  POST /:jobId/cancel',
  },
  {
    verdict: 'not-by-company', why: 'a message is kept for the person it was sent to. It may name a record, and is not judged again when it is read', under: '/api/v1/notifications',
    doors: 'GET,POST,PUT,PATCH,DELETE  GET,POST,PUT,PATCH,DELETE /read  GET,POST,PUT,PATCH,DELETE /read/all',
  },
  {
    verdict: 'not-by-company', why: 'who may change an app takes away or writes rows of whole objects: an uninstall drops the tables of the package unless told to keep them, the delete of an object drops its table where asked to, and a publish writes the seeds it carries', under: '/api/v1',
    doors: 'DELETE /packages/:id  DELETE /meta/:type/:name  POST /meta/:type/:name/publish  POST /packages/:id/publish-drafts',
  },
  {
    verdict: 'not-by-company', why: 'a public form is sent in by nobody in particular; it writes one record and answers no other: its id, and what the server numbered it with', under: '/api/v1/forms/:slug',
    doors: 'GET  POST /submit',
  },
  {
    verdict: 'not-by-company', why: 'a repair over every record, for who manages the platform', under: '/api/v1/meta',
    doors: 'POST /_migrate-record-currency-codes  POST /_migrate-unit-codes',
  },
  {
    verdict: 'not-by-company', why: 'the link itself is the key, made by a door that is asked', under: '/api/v1',
    doors: 'GET /share-links/:token/messages  GET,PUT /storage/_local/raw/:token  GET /storage/upload-links/:token',
  },
  {
    verdict: 'not-by-company', why: 'who uploaded a file may name it anew. Anybody else needs the edit grant on attachments, must not be held to their own rows there (the baseline holds every member to them), and must be able to edit the record', under: '/api/v1',
    doors: 'PATCH /attachments/:id',
  },
  {
    verdict: 'not-by-company', why: 'takes up a row the person made themselves', under: '/api/v1',
    doors: `
      DELETE /calendar-feeds/:id  POST /calendar-feeds/:id/reset  DELETE /comments/:id  DELETE /comments/reactions/:id
      DELETE /attachments/:id  DELETE /personal-views/:id  DELETE /work/notes/:id  DELETE /work/tasks/:id`,
  },

  // ── No records ────────────────────────────────────────────────────────────
  {
    verdict: 'no-records', why: 'patterns: what runs before every door, the assistant, which this repository does not serve, and the refusal of an unknown share link path', under: '',
    doors: 'ALL /*  GET,POST,PUT,PATCH,DELETE /api/v1/ai/*  GET,POST,PUT,PATCH,DELETE /api/v1/share-links/*',
  },
  {
    verdict: 'no-records', why: 'who a person is, how they sign in, and what connects as them', under: '/api/v1/auth',
    doors: `
      ALL /*  GET /admin/authorized-clients  POST /admin/authorized-clients/withdraw  POST /admin/ban-user  GET /admin/client-address  POST /admin/create-user
      POST /admin/has-permission  POST /admin/import-users  POST /admin/list-platform-admins  POST /admin/oauth2/toggle-disabled  POST /admin/remove-user
      POST /admin/roster-states  POST /admin/scim/delete-group-mapping  POST /admin/scim/mint-credential  POST /admin/scim/revoke-credential
      POST /admin/scim/set-group-mapping  POST /admin/set-user-manager  POST /admin/set-user-password  POST /admin/unban-user  POST /admin/unlink-account  POST /admin/unlock-user
      POST /admin/add-sso-user  POST /admin/import-sso-users  POST /admin/remove-sso-user  GET /admin/sso/delete-impact  GET /admin/sso/groups-claim
      POST /admin/sso/get-attribute-mapping  POST /admin/sso/get-groups-claim  POST /admin/sso/register  POST /admin/sso/register-saml
      POST /admin/sso/request-domain-verification  POST /admin/sso/set-attribute-mapping  POST /admin/sso/set-groups-claim  POST /admin/sso/update-provider  POST /admin/sso/verify-domain
      GET /authorized-clients  POST /authorized-clients/withdraw  GET /bootstrap-status  GET /client-address  GET /config  GET /me/localization  GET /me/permissions
      POST /oauth-consent/request  GET /oauth2/client-name  GET /one-time-token/handoff  POST /organization/add-member  POST /organization/admit-invitation
      GET /organization/invitation-preview  POST /send-verification-email  POST /set-initial-password  POST /sys-oauth-application/register  POST /sys-session/revoke
      POST /service-account/create-key  POST /service-account/register  POST /service-account/restore-key  POST /service-account/resume
      POST /service-account/retire  POST /service-account/revoke-key  POST /service-account/set-owner  POST /service-account/suspend`,
  },
  {
    verdict: 'no-records', why: 'who may do what: grants, posts and defaults', under: '/api/v1/security',
    doors: `
      GET /access-overview  GET /access-adjustment-findings  POST /access-impact  POST /company-coverage  GET /my-delegable-scope  GET /package-access-census
      GET /object-default-visibility  GET,PUT /object-default-visibility/:object  GET /users/:id/effective-access  GET /positions/:name/object-access
      PUT /positions/:name/adjustment  PUT /permission-sets/:name/adjustment  POST /permission-sets/:name/clone  POST /_activation/:type/:name
      GET /suggested-bindings  POST /suggested-bindings/:id/confirm  POST /suggested-bindings/:id/dismiss  POST /suggested-bindings/:id/reopen`,
  },
  {
    verdict: 'no-records', why: 'what an app is made of', under: '/api/v1/meta',
    doors: `
      GET  GET /types  GET /diagnostics  GET /_drafts  GET /_loose-counts  POST /_migrate-stored  GET /app/:appId/bundle  GET /book/:name/tree  GET /object/:name/state/:field
      GET /:type  GET,PUT /:type/:name  GET /:type/:ns/:name  GET /:type/:name/audit  GET /:type/:name/diff  GET /:type/:name/history  GET /:type/:name/layers
      GET /:type/:name/published  GET /:type/:name/references  POST /:type/:name/rollback`,
  },
  {
    verdict: 'no-records', why: 'installed packages', under: '/api/v1/packages',
    doors: `
      GET,POST  GET,PATCH /:id  GET /summary  GET /export  POST /publish  POST /ensure-organization-customization
      GET /:id/commits  POST /:id/commits/:commitId/revert  GET /:id/customizations  GET /:id/export  PATCH /:id/enable  PATCH /:id/disable
      POST /:id/discard-drafts  POST /:id/duplicate  POST /:id/ensure-customization  POST /:id/move-in  POST /:id/publish  POST /:id/revert  POST /:id/rollback`,
  },
  {
    verdict: 'no-records', why: 'what flows there are, and what they connect to', under: '/api/v1/automation',
    doors: `
      GET /_status  GET /actions  POST /_source-trial  GET,PUT,DELETE /:name  GET,PUT,DELETE /:ns/:name  POST /:name/clone  POST /:ns/:name/clone  POST /:name/toggle  POST /:ns/:name/toggle
      GET /connectors  GET,POST,DELETE /connectors/:name/connection  GET,POST,DELETE /connectors/:ns/:name/connection
      GET /connectors/credential-refs  PUT,DELETE /connectors/credential-refs/:ref  GET /connectors/oauth/callback`,
  },
  {
    verdict: 'no-records', why: "the person's own devices, keys and preferences", under: '/api/v1',
    doors: `
      GET,POST,PUT,PATCH,DELETE /notifications/devices  GET,POST,PUT,PATCH,DELETE /notifications/devices/:deviceId  GET,POST,PUT,PATCH,DELETE /keys  GET /me/apps
      GET /messaging/me/preferences  GET /messaging/preference-options  GET,DELETE /messaging/me/slack-link  POST /messaging/me/slack-link/confirm  POST /messaging/me/slack-link/proposal`,
  },
  {
    verdict: 'no-records', why: 'messages sent out, with the text the caller gives', under: '/api/v1',
    doors: `
      POST /email/render  POST /email/send  POST /messaging/in-app-messages  POST /messaging/notification-templates/:id/preview
      GET,PUT,DELETE /messaging/slack/account  GET /messaging/slack/links  DELETE /messaging/slack/links/:id`,
  },
  {
    verdict: 'no-records', why: 'an outside database: its tables, and an object made from one', under: '/api/v1/datasources/:name/external',
    doors: 'GET /tables  POST /tables/:remote/draft  POST /tables/:remote/import  POST /refresh-catalog  POST /validate',
  },
  {
    verdict: 'no-records', why: 'bytes on their way in; the door that puts them on a record is asked', under: '/api/v1/storage/upload',
    doors: 'POST /presigned  POST /chunked  PUT /chunked/:uploadId/chunk/:chunkIndex  GET /chunked/:uploadId/progress  POST /chunked/:uploadId/complete',
  },
  {
    verdict: 'no-records', why: 'answers a definition, a choice or a compiled query, and no row', under: '/api/v1',
    doors: `
      GET /analytics/meta  POST /analytics/sql  GET /ui/view/:object/:type  GET /data/:object/change-owner/cascades
      GET,DELETE /mcp  GET,POST,DELETE /mcp/skill`,
  },
  {
    verdict: 'no-records', why: 'what the server is and says about itself', under: '/api/v1',
    doors: `
      GET  GET /health  GET /ready  GET /discovery  GET /discovery/restriction-profile  GET /openapi.json  GET,POST /dev/metadata-events  GET /branding/logo
      GET /i18n/locales  GET /i18n/labels/:object/:locale  GET /i18n/translations/:locale`,
  },
  {
    verdict: 'no-records', why: 'settings, and what a client asks before it signs in', under: '',
    doors: `
      GET /api/settings  GET,PUT /api/settings/:namespace  POST /api/settings/:namespace/:actionId  GET /api/settings/deployment/notice  POST /api/settings/deployment/notice/hide
      GET /.well-known/objectstack  GET /.well-known/openid-configuration  GET /.well-known/oauth-authorization-server  GET /.well-known/oauth-authorization-server/api/v1/auth
      GET /.well-known/oauth-protected-resource  GET /.well-known/oauth-protected-resource/api/v1/mcp`,
  },
];

/** The MCP tools, by name. */
export const TOOLS: Readonly<Record<Verdict, string>> = {
  asked: `
    query_records aggregate_records get_record get_record_context query_dataset read_file search_knowledge run_action resume_run
    create_record update_record delete_record delete_records create_upload_link`,
  'not-by-company': '',
  'no-records': `
    describe_object list_objects list_actions list_datasets list_remote_tables import_object validate_expression
    read_package_doc search_package_docs get_current_user`,
};

/**
 * The domains of the raw dispatcher, where a hosted environment is served
 * without the REST server. `/data` has code of its own there, so it is asked
 * there too, and the test holds its routes to the ones of that domain. Every
 * other domain is the code behind its mounted routes, or hands the request to the
 * same service, and stands above.
 */
export const DOMAINS: { readonly asked: string; readonly mounted: string } = {
  asked: 'GET /data/:object  GET,PATCH,DELETE /data/:object/:id  POST /data/:object  POST /data/:object/query',
  mounted: `
    /health /ready /analytics /i18n /notifications /security /keys /keys? /ui /share-links /packages /automation /auth /approvals/act
    /webhooks/redeliver /webhooks/test /jobs/run-again /comments /personal-views /attachments /work /calendar-feeds /print /ai /actions
    /mcp/skill /mcp/skill? /mcp /mcp? /meta`,
};

/** The kinds of declared endpoint (ADR-0121). The two that are refused at publish are never served. */
export const ENDPOINTS: Readonly<Record<string, Verdict>> = {
  object_operation: 'asked', flow: 'asked', script: 'no-records', proxy: 'no-records',
};

/** `METHOD pattern` of a list of doors. */
export const doorsOf = (doors: string, under = ''): string[] =>
  doors.trim().split(/\s{2,}/).filter(Boolean).flatMap((door) => {
    const [methods, path = ''] = door.split(' ');
    return methods!.split(',').map((method) => `${method} ${under}${path}`);
  });
export const namesOf = (names: string): string[] => names.trim().split(/\s+/).filter(Boolean);
