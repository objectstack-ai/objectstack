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
// There is no fourth bucket and no pattern that catches a family. A door nobody
// wrote down turns the test red, and so does a line whose door is gone.
//
// ── A new door ──────────────────────────────────────────────────────────────
//
// If it answers or writes records: put it under `asked` AND give it a line in
// the test. The test proves that each `asked` door was really gone through, so
// the word alone does not turn it green. If a door is not asked yet for a
// reason that belongs in no public text, its line says "asked separately".
//
// ⛔ `not-by-company` is not the way out of a red run. It holds what the note
// under ADR-0117 D6 names («这一轮不按公司算的»), what a person holds as a link,
// and what a grant over another object opens. The company is written on a
// record, and no wall stands between the companies of an organization; these
// lines say where the difference shows.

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
      GET /:id/lock  POST /locks  GET /:id/field-access  GET,POST /:id/shares  DELETE /:id/shares/:shareId
      POST /:id/change-owner  POST /change-owner  POST /move-company  POST /move-company/preview`,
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
      POST /comments/threads/query  PUT /comments/:id/resolution  GET /attachments/:id/versions
      GET /storage/files/:fileId  GET /storage/files/:fileId/url  GET /storage/files/:fileId/preview  GET /storage/files/:fileId/preview/url
      POST /storage/upload/complete  PUT /storage/upload-links/:token`,
  },
  {
    verdict: 'asked', why: 'code that runs as the person, and shows them records', under: '/api/v1',
    doors: `
      POST /actions/:object/:action/:recordId  POST /actions/:ns/:object/:action/:recordId  POST /actions/:object/:action  POST /mcp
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
    verdict: 'not-by-company', why: `an approval is opened by being asked, or by the right to act for the one who is; ${NOTE} lists it as a proposal and this is what happens today`, under: '/api/v1/approvals',
    doors: `
      GET,POST /act  GET /requests  GET /requests/:id  GET /requests/:id/actions  POST /requests/:id/approve  POST /requests/:id/reject
      POST /requests/:id/comment  POST /requests/:id/reassign  POST /requests/:id/recall  POST /requests/:id/remind
      POST /requests/:id/request-info  POST /requests/:id/resubmit  POST /requests/:id/revise`,
  },
  {
    verdict: 'not-by-company', why: `a sharing rule is managed for the whole organization; ${NOTE} lists it as a proposal and this is what happens today. Whom a rule reaches is asked`, under: '/api/v1/sharing',
    doors: 'GET,POST /rules  GET,DELETE /rules/:idOrName  POST /rules/:idOrName/evaluate  GET /shareable-objects',
  },
  {
    verdict: 'not-by-company', why: `a webhook sends as the system, to where an administrator said; ${NOTE} lists it as a proposal and this is what happens today`, under: '/api/v1',
    doors: 'POST /webhooks/redeliver  POST /webhooks/test  POST /security/_activation/webhook/:ns/:name',
  },
  {
    verdict: 'not-by-company', why: `the caller is a signature, or an operator who starts a job, and the work runs as the system (${NOTE})`, under: '/api/v1',
    doors: `
      POST /automation/hooks/:flowName/:hookId  POST /automation/hooks/:ns/:flowName/:hookId
      POST /automation/_sync-run  POST /automation/_sync-purge  POST /automation/_record-starts  POST /jobs/run-again`,
  },
  {
    verdict: 'not-by-company', why: 'the log of runs is opened by the read grant on that log, not by the records a run touched', under: '/api/v1/automation',
    doors: `
      GET /:name/runs  GET /:name/runs/:runId  GET /:ns/:name/runs  GET /:ns/:name/runs/:runId
      POST /:name/runs/:runId/cancel  POST /:ns/:name/runs/:runId/cancel  POST /:name/runs/:runId/restore-suspension  POST /:ns/:name/runs/:runId/restore-suspension`,
  },
  {
    verdict: 'not-by-company', why: 'a public form is sent in by nobody in particular; it writes one record and answers none', under: '/api/v1/forms/:slug',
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
    verdict: 'not-by-company', why: 'takes up a row the person made themselves', under: '/api/v1',
    doors: `
      GET /data/import/jobs  POST /data/import/jobs/:jobId/cancel  DELETE /calendar-feeds/:id  POST /calendar-feeds/:id/reset  DELETE /comments/:id  DELETE /comments/reactions/:id
      DELETE,PATCH /attachments/:id  POST /attachments/:id/versions/:number/restore  DELETE /personal-views/:id  DELETE /work/notes/:id  DELETE /work/tasks/:id`,
  },

  // ── No records ────────────────────────────────────────────────────────────
  {
    verdict: 'no-records', why: 'answers no request of its own, or serves nothing in this repository', under: '',
    doors: 'ALL /*  ALL /api/v1/auth/*  GET,POST,PUT,PATCH,DELETE /api/v1/ai/*  GET,POST,PUT,PATCH,DELETE /api/v1/share-links/*',
  },
  {
    verdict: 'no-records', why: 'who a person is, how they sign in, and what connects as them', under: '/api/v1/auth',
    doors: `
      GET /admin/authorized-clients  POST /admin/authorized-clients/withdraw  POST /admin/ban-user  GET /admin/client-address  POST /admin/create-user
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
      GET /:type  GET,PUT,DELETE /:type/:name  GET /:type/:ns/:name  GET /:type/:name/audit  GET /:type/:name/diff  GET /:type/:name/history  GET /:type/:name/layers
      GET /:type/:name/published  GET /:type/:name/references  POST /:type/:name/publish  POST /:type/:name/rollback`,
  },
  {
    verdict: 'no-records', why: 'installed packages', under: '/api/v1/packages',
    doors: `
      GET,POST  GET,PATCH,DELETE /:id  GET /summary  GET /export  POST /publish  POST /ensure-organization-customization
      GET /:id/commits  POST /:id/commits/:commitId/revert  GET /:id/customizations  GET /:id/export  PATCH /:id/enable  PATCH /:id/disable
      POST /:id/discard-drafts  POST /:id/duplicate  POST /:id/ensure-customization  POST /:id/move-in  POST /:id/publish  POST /:id/publish-drafts  POST /:id/revert  POST /:id/rollback`,
  },
  {
    verdict: 'no-records', why: 'what flows there are, and what they connect to', under: '/api/v1/automation',
    doors: `
      GET /_status  GET /actions  POST /_source-trial  GET,PUT,DELETE /:name  GET,PUT,DELETE /:ns/:name  POST /:name/clone  POST /:ns/:name/clone  POST /:name/toggle  POST /:ns/:name/toggle
      GET /connectors  GET,POST,DELETE /connectors/:name/connection  GET,POST,DELETE /connectors/:ns/:name/connection
      GET /connectors/credential-refs  PUT,DELETE /connectors/credential-refs/:ref  GET /connectors/oauth/callback`,
  },
  {
    verdict: 'no-records', why: "the person's own messages, devices, keys and preferences", under: '/api/v1',
    doors: `
      GET,POST,PUT,PATCH,DELETE /notifications  GET,POST,PUT,PATCH,DELETE /notifications/read  GET,POST,PUT,PATCH,DELETE /notifications/read/all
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
      GET /analytics/meta  POST /analytics/sql  GET /ui/view/:object/:type  GET /data/:object/change-owner/cascades  POST /data/:object/move-company/default
      POST /actions//:action  GET,DELETE /mcp  GET,POST,DELETE /mcp/skill`,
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
 * there too. Every other domain is the code behind its mounted routes, or hands
 * the request to the same service, and stands above.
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
