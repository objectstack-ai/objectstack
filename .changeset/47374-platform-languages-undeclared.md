---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
'@objectstack/service-analytics': patch
'@objectstack/plugin-auth': patch
'@objectstack/lint': patch
'@object-ui/app-shell': patch
---

fix(i18n)!: the platform's menus and system fields read in the person's language, whatever languages the project declares

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered platform-column-label-duplicate-in-platform-languages -->

In a project whose `i18n.supportedLocales` leaves a language out, a person who picked that language read the Setup, Account and Workbench menus, the platform's objects and the metadata forms in English, although their translations ship and are loaded. A `/meta` read now serves them in every platform language.

- A reader of Traditional Chinese in a project that declares Simplified Chinese gets the platform's text in Traditional Chinese.
- The system fields (Owner, Created At and the others) have a label and a description in all eleven platform languages. Seven had none and read in English: Traditional Chinese, Arabic, French, Brazilian Portuguese, Russian, German and Korean.
- The project's own objects, views and apps are served as before, and `GET /i18n/locales` still answers the declared languages.
- A chart or report that groups the platform's records by an option field names its groups in the same language as the field's options.
- An invitation mail names the invited person's role in the language of the mail.
- A platform object saved from a session in one of these languages stores its source text, not the translation.
- A save already puts a label back to its source text when the label equals the source's translation in some language. It now looks in all eleven platform languages, not only the declared ones and the four above. So an `owner_id` somebody renamed to `Eigentümer` in Studio is stored as typed today, and goes back to `Owner` at its next save or when the stored rows are migrated. On a platform object, `Email` renamed to `E-Mail` goes back the same way. A label that is no translation of the source stays as typed.

**BREAKING** for an app with a visible field whose label is the platform's own name for `owner_id`, or for a `created_*` / `updated_*` column, in one of those seven languages. `os validate`, `os build`, `os lint` and the metadata publish door now refuse it as `field-label-duplicate`, because a reader of that language sees two columns of one name. English, Simplified Chinese, Japanese and Spanish were already compared. For example, `account_manager: Field.text({ label: 'Eigentümer' })` built before and is refused now: a German reader sees `owner_id` as Eigentümer too.

Fix, any one of these:

- give the field another label;
- give the field a label of its own in that language, in a translation bundle, and list the language in `i18n.supportedLocales`;
- give the platform column another label in that language, in a translation bundle (`objects.OBJECT.fields.owner_id.label`), and list the language in `i18n.supportedLocales`;
- set `hidden: true` on the field readers should not see.

A translation in a language that `i18n.supportedLocales` leaves out passes the check but is not served on your objects, so the reader would still see two columns of one name.

An app already installed keeps being served. Its next build or publish is refused until one of the two labels changes.
