---
'@objectstack/platform-objects': patch
---

fix(platform-objects): an organization adds its own fields and field groups to tasks and notes — Tasks and Notes is a business package the platform delivers, with its own customization package

Clause-②: yes
Metadata-protocol: none — no authorable key, value or metadata type changes; the manifest of one package the platform registers moves from `scope: 'system'` to `scope: 'project'` and declares the namespace `work`.

`sys_task` and `sys_note` say that an organization adds fields and views to them, but their package, Tasks and Notes (`com.objectstack.platform-objects.work`), was registered as a kernel package, and a kernel object is not customizable in this version. The ensure door (`POST /api/v1/packages/com.objectstack.platform-objects.work/ensure-customization`) answered `409`, Studio left the package out of its list, and the refusals that sent an administrator to the package's customization package named one that could not be created.

Tasks and Notes is now a business package the platform delivers, as Workbench is (ADR-0146 D3, the note dated 2026-12-12):

- Studio lists **Tasks and Notes**. On a task or a note an administrator adds a field (`NAME__c`) and arranges field groups; Save writes them into `com.objectstack.platform-objects.work.custom` (namespace `work_custom`), which the ensure door creates on first use. Everyone is then served the field and the group on the task form.
- The package stays the platform's: it is read-only, it cannot be disabled or deleted, and no object is authored into it. Setup's package list shows it and offers none of those actions.
- Another application's customization package may still add a field to a task or a note. Only `com.objectstack.platform-objects.work.custom` arranges their field groups.

For an existing deployment: the namespace `work` and the customization namespace `work_custom` now belong to this package. A package of yours that declares either namespace is refused at install with `NAMESPACE_CONFLICT`. One that was stored before the upgrade is left out of the package registry at the next start, with an error line that names it and the conflict; rename its namespace and restart. Nothing stored changes, and the object names `sys_task` and `sys_note` stay as they are.
