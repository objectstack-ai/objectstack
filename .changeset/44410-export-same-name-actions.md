---
'@objectstack/runtime': patch
---

fix(runtime): the export of an app keeps both of its actions of one name when the environment customized one of them

Clause-②: no
Metadata-protocol: none

An app may ship two actions of one name, on two objects or on an object and on none. When the environment customized one of them, `GET /packages/ID/export` of the app carried the other one only, so an app exported from one server and installed on another lost a button. The export now carries both, each as the app ships it.
