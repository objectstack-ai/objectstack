---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

fix(app-shell): a new email template with a locale is published at that locale

Creating an email template with a locale in App Studio said that the package already had it, and left a draft nothing could publish or discard. The create now publishes the template at the locale it was given, opens it there, and takes back that same draft when the publish is refused.

A template that exists in one language no longer blocks the same name in another language. The same name in the same language is still refused before anything is saved.
