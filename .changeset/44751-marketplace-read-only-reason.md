---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(ui): the detail of an app installed from the marketplace no longer says to change its source code

Clause-②: yes (widening)
Metadata-protocol: none

- In Setup, Installed apps, the detail of an app that came from the marketplace says so, and says where to upgrade it (not where this deployment has the marketplace switched off), where to customize it and, to an administrator whose list offers Uninstall on it, how to remove it. It said that the package was loaded from code and had to be changed in its source and deployed again, and its scope read "Read-only · code"; the scope now reads "Read-only".
- The detail of one of its modules says the same of the module, that it is upgraded together with its app, and that it can be disabled and enabled again.
- A package loaded from code keeps its sentence and its scope.
