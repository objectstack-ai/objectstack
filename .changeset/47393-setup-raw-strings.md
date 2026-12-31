---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-datasource': patch
---

fix(setup): five Setup screens say it in words instead of system strings

Clause-②: yes (widening)
Metadata-protocol: none

- **Audit log.** The details of an entry name the tenant, the person and the record. Their ids are no longer printed; a button beside each name copies the id. What you may not read, or what is gone, reads "record unavailable", and its id can still be copied. Where the browser does not copy it, as on a page served over plain `http`, the id is shown to be selected.
- **Background jobs.** The job that keeps sharing with business units up to date has a name in all 11 languages. The list showed `sharing_unit_row_upkeep`.
- **Data sources.** Test connection answered the driver's own words, such as `timeout expired`. A timeout, a refused connection, an unknown host, a refused sign-in and a missing database are now each a sentence in your language, with the host and port and what to check. Where the address in the settings cannot be read, the sentence names no address. Any other failure keeps the driver's text behind "Connection test failed", with passwords taken out.
- **Disabling a package.** The list of positions and permission sets that stop working shows a stored name only where two items of one kind share a label.
- **Public forms.** With no public form yet, the page links to the forms in App Studio. Someone who cannot open App Studio is told to ask an administrator who can.
- For hosts: `testConnection` of the `datasource-admin` and `external-datasource` services takes an optional last argument, `{ locale }`. With it a failure's `error` is that sentence; without it, the driver's text as before. The admin list's `statusReason` and the server log keep the driver's text.
- `@object-ui/i18n` gains `publicFormsSetup.emptyBodyNoStudio`, `publicFormsSetup.emptyAction`, and `console.system.auditLog.idNotCopied`.
