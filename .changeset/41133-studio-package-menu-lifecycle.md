---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): the package ⋯ menu disables, enables and deletes the package it is on

Clause-②: no
Metadata-protocol: none

Studio's ⋯ menu on a package's 概览 Overview gains three rows, so a developer no longer leaves for Setup → Packages to switch off or remove their own package:

- **Disable**, on an enabled package the server says can be disabled, behind the confirmation Setup → Packages shows: the positions and permission sets that go out of service, and how many people hold them ("could not count" when the count cannot be read, never 0). In Studio the confirmation also says how many unpublished drafts the package has. Studio then stays on 概览, which reads 已停用 Disabled, and the row turns to **Enable**.
- **Enable**, on a disabled package. It runs at once.
- **Delete package**, only on a package authored in this environment, behind the confirmation Setup → Packages shows: structure only or structure and data, what the package holds, and the package's name typed. After the delete Studio opens the package the person was last in that is still listed. When there is none, it opens Setup → Packages for a person who holds both Setup Access (`setup.access`) and Manage Platform Settings (`manage_platform_settings`), and Studio's list of loose flows for anyone else, because Studio has no page that lists packages.

An installed or marketplace package draws no Delete in Studio, and Disable only where the server offers it. Installing, importing, upgrading and uninstalling stay in Setup → Packages, as does the list of all packages; 「在设置中管理…」 Manage in Setup… still leads there.

Setup → Packages' detail sheet now offers Disable, Enable and Delete only to a person who holds the "Manage Metadata" permission, and says why when it does not. Before, an organization administrator without it was shown buttons that the server answered with a refusal.

No request, verdict or stored value changes: the same three package doors are called, and the server decides as before.
