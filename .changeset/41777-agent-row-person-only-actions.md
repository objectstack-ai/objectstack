---
'@objectstack/platform-objects': patch
---

fix(platform-objects): Setup → Users no longer offers Set Password, Set Manager or Impersonate User on an AI service account's row

Clause-②: no
Metadata-protocol: none

An AI service account (ADR-0151, `sys_user.principal_kind == 'agent'`) never signs in, holds no password, and its accountable owner is `accountable_user_id`, never a reporting line. Its row in Setup → Users still offered three actions that only make sense for a person:

- **Set Password** (`set_user_password`), on a self-hosted environment.
- **Set Manager** (`set_user_manager`), everywhere.
- **Impersonate User** (`impersonate_user`), where the admin plugin is on. The session it would start is refused for the account.

Each `visible` predicate now leaves out an AI service account's row. A person's row is offered each action as before, including a row with no stored `principal_kind` and a list row that does not carry the column. Remove Manager stays offered wherever a manager is set, so a link already on an account's row can still be cleared. The doors themselves are unchanged.
