---
'@object-ui/app-shell': patch
---

fix(console): the position page's What they can do tab names the app that owns each object

Clause-②: no
Metadata-protocol: none

On a position's page under Setup, the 能做什么 / What they can do table now shows a smaller line under each object's name with the app that owns it, as the access overview does. Two objects that share a label, such as two 产品 from two apps, can be told apart, and rows with the same label sort by app. The platform's own objects say 平台 / Platform. While the package list cannot be read, the line shows the package id; an object that names no package shows no line.

No prop or metadata changed. Nothing to migrate.
