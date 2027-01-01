---
'@object-ui/app-shell': patch
---

fix(app-shell): going from one object's list to another's asks for the new object's own columns from the first request

Clause-②: no
Metadata-protocol: none

An object that declares no list view was first read through the previous object's default view: the page still held that object's saved views until the new object's arrived, so the first request named columns the new object does not have and the server refused it with a 400. Saved views and stored view settings are now used only for the object they were read for. A stored sort or density of one object's view no longer applies for a moment to another object's view of the same name either.
