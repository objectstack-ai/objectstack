---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the object picker's refusal says the current object is kept when it is

Clause-②: no
Metadata-protocol: none

In Studio's field inspector, a Lookup's *Related object* or a roll-up's *Child object* that already has a target keeps it when the typed text names no object, but the refusal line still read "No object chosen". The line now reads "“{text}” is not an object; the current object is kept." (zh: 「“{text}”不是对象，已保留当前对象。」) whenever a stored target was kept; an empty field keeps the "No object chosen" line. `@object-ui/i18n` adds the `engine.inspector.objectPicker.notAnObjectKept` studio string in en and zh.
