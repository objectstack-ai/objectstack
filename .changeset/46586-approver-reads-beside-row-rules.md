---
'@objectstack/plugin-security': patch
---

fix(security): a row rule of another permission set no longer hides the record an approver has to decide

Clause-②: yes (widening)
Metadata-protocol: none

While an approval step waits on a person, they read the one record the request is about. A person who also held a permission set with a row rule (`rowLevelSecurity`) that leaves the record out was answered `404` for it, and could still approve it. Now no row rule of a set they hold takes that record from them, and neither does the object's `defaultRowScope`.

- **Every read follows**: by id and in lists, counts, search, analytics, MCP, the record's comments and attachments, and `security/explain`, which reports the rule as leaving the record out and the approval request as what admits it. The record's details open as far as they do for an approver without the rule.
- **An administrator who may decide any request** reads the same way every record a request is pending on in their organization, also where the step waits on others, until that request ends.
- **On every object the record opens inside the reader's own organization.** Where a deployment keeps organizations apart, an object whose records carry no organization keeps its row rules for the approver too. The platform's own rules on its tables (such as accounts, sign-ins, teams, invitations, audit records, and a person's messages and preferences) stay as they are.
- **What stays:** the rules bound every other record, and a row rule on a detail object still bounds that object's rows. Hidden fields are as before. The step gives a read only, and it ends with the step.
- **For a client:** an update or delete by id of that record answers `403 PERMISSION_DENIED` where it answered `404 RECORD_NOT_FOUND`, since the approver now reads the row. Nothing is written either way.

To keep a record from a person, do not make them its approver. A row rule in another set of theirs does not do it while the step waits.
