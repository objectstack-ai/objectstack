---
'@objectstack/plugin-security': patch
'@objectstack/metadata-protocol': patch
---

Clause-②: no
Metadata-protocol: none

The refusals that send an administrator to copy a packaged permission set (or any item an override cannot reach) now name the action by its common name, "Save as new", instead of "New similar". The `NOT_OVERRIDABLE` lock refusal's guidance (`userMessage`) names it in the caller's language: "另存为新权限集" in Chinese (Traditional in Traditional characters), and the usual "Save As" wording elsewhere (「名前を付けて保存」, "다른 이름으로 저장", «Guardar como», « Enregistrer sous », „Speichern unter“, "Salvar como", «Сохранить как», "حفظ باسم"), where it used to leave the English label untranslated. The diagnostic `message`, the permission-set row of the packaged-base remedies and the declared-override remedy for a type the metadata door creates read "Save as new" too. Wording only: no code, status, route or key changes.
