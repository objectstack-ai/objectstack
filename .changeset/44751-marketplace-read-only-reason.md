---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(ui): the detail of an app installed from the marketplace no longer says to change its source code

Clause-②: no
Metadata-protocol: none

- In Setup, Installed apps, the detail of an app that came from the marketplace says so, and says that it is updated from the marketplace and customized in App Studio. It said that the package was loaded from code and had to be changed in its source and deployed again, and its scope read "Read-only · code"; the scope now reads "Read-only".
- A package loaded from code keeps its sentence and its scope.
