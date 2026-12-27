---
'@object-ui/app-shell': patch
---

fix(app-shell): Setup's 「添加权限」 puts a position's supplemental permissions in 组织定制 without asking for a package, and says a colleague's change in words

Clause-②: no
Metadata-protocol: none

Setup → Positions → an app's position → 能做什么 → 添加权限:

- **No package question.** The first single permission on a position used to open a second dialog that asked which software package to store the supplemental set in, until the deployment had 组织定制 (`com.objectstack.organization-customization`). Picking an entry there tied the grant to that app's pair. The set now goes to 组织定制, which is set up on the first save when the deployment does not have it yet, as the new-position and new-permission-set dialogs already do. A supplemental set that already exists stays in its package. When 组织定制 is read-only in the deployment, or cannot be set up, the dialog says so and writes nothing.
- **A colleague's change in words.** When someone else changes the same position's permissions at the same moment, the dialog used to show the server's English sentence with a version hash. It now says, in the reader's language, that the permissions were just changed by someone else and have been read again. What the person chose stays in the dialog, so a second 添加 is enough. Other refusals still show the server's sentence.
- **Long errors wrap.** A long word in the dialog's error, such as a version hash, now breaks inside the dialog and no longer pushes the fields and buttons past its edge.
