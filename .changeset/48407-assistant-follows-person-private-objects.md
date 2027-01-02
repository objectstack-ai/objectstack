---
'@objectstack/plugin-security': patch
---

fix(plugin-security): an assistant signed in through the browser reaches a private business object as its person does

Clause-②: yes (widening)
Metadata-protocol: none

**This opens records that were closed to these assistants.** An object marked `access: { default: 'private' }` was closed to every assistant a person connected by browser sign-in (OAuth), even when that person could read it. The same person's API key could read it. Now the assistant follows the person.

- **What opens.** Where the person's own grant reaches a private business object, their assistant reads its records with `data:read`, and creates, changes and deletes what the person may with `data:write`. This holds for the record tools, files, datasets, flows that run as the user, `search_knowledge` and `get_record_context`.
- **An administrator's assistant reads every record of every private business object**, and with `data:write` changes and deletes them, as the administrator does.
- **Assistants that are already connected change too**, with no new consent.
- **There is no setting on an object that keeps assistants off it.** Review who holds a grant on your private objects. A person can withdraw an assistant they authorized.
- **What stays closed.** Private system objects (named `sys_*`, or declaring `isSystem: true`), an object behind `requiredPermissions`, handing a record to another owner, export, and managing shares.
- **Not changed.** A person's own access, API keys, AI service accounts, and permission sets with a plain `'*'`, which still do not cover a private object.
