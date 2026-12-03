---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

Clause-②: no
Metadata-protocol: none

The account menu (the avatar menu and the sidebar foot's row) gains a 「系统设置」 / "Setup" entry that opens `/apps/setup`, drawn only for a member whose capability set holds `setup.access` (`holdsSetupAccess`, read from `usePermissions().systemPermissions`, as the shell's other Setup gates read it). A member without it sees no entry. The label is the new `user.setup` key in every locale pack. Where a member lands at sign-in is unchanged (objectstack#39062).
