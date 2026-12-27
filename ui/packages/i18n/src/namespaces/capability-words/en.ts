/**
 * English (en) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/en.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const en = { … }` and `export default en`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const en = {
  capability: {
    // objectstack#41608: what each curated platform capability permits, shown
    // under its label on the permission-set system-functions tab. These mirror
    // the registry's English descriptions (`PLATFORM_CAPABILITIES`), key for key.
    description: {
      manage_users: 'Create, edit, and deactivate users across the platform.',
      manage_org_users: 'Manage members within the caller’s organization.',
      manage_metadata: 'Author and publish object/view/flow and other metadata. A holder can change what every permission set and position grants, so give it only to people you would make administrators.',
      manage_platform_settings: 'Configure global platform settings (mail, storage, AI, licensing, …) and platform-only Setup pages.',
      setup_access: 'Enter the Setup app shell.',
      setup_write: 'Save changes to tenant/Setup settings pages, start a data sync now, and remove the rows a data sync wrote.',
      studio_access: 'Enter the App Studio metadata-design surfaces.',
      manage_sharing: 'Administer record sharing: author and evaluate sharing rules, and manage per-record shares beyond one’s own records.',
      view_all_audit_log: 'Read every compliance-ledger (sys_audit_log) row the holder’s ledger grant and row scope reach, past the parent-record read gate: rows about deleted records, ended sessions and records the holder cannot open. Under an organization wall an organization reader’s row scope is the rows about its organization (tenant_id); a platform administrator reads every row, deployment-level rows included. Under the single tenancy posture too, where no wall is enforced, deployment-level rows (no tenant_id) are served only to the platform administrator. Field-level security still narrows each row’s before/after snapshots.',
      manage_mailboxes: 'Administer inbound mailboxes: read the mailbox directory, and read every mirrored inbound message and its record associations in the holder’s organization past the mail read gates, the unassociated pool (messages no record matched) included. Without it a message is served only to its mailbox’s owner and to a caller who can read a record it is associated with.',
      manage_connector_connections: 'Connect, reconnect and revoke the holder’s organization’s connection of an OAuth2 connector instance, and read its status. A connection authorizes the platform to call the vendor on the organization’s behalf; no token is ever shown to the holder.',
      manage_knowledge_sources: 'Create, change and remove knowledge sources, together with Manage Metadata. A knowledge source sends the fields it lists, for every record it selects, to the embedding provider and starts an index build that may be billed.',
    },
  },
};

export default en;
