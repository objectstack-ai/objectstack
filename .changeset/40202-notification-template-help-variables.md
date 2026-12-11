---
'@objectstack/service-messaging': patch
---

fix(messaging): the notification template help no longer promises title and body on every topic

Clause-②: no
Metadata-protocol: none

The help under Subject / Title and Body on Setup's notification template form now says what a template on the chosen topic can actually use. That is `{{ topic }}`, plus each value the topic sends, written `{{ name }}` or `{{ payload.name }}` (the topic picker lists them). `{{ title }}` and `{{ body }}` are offered only on topics sent as notifications.

The help used to name `{{ title }}` and `{{ body }}` for every topic. The SMS sign-in code and SMS invitation topics fill neither, so an administrator who followed the help sent texts with blanks in them. The help is updated in all 11 platform locales. No rendering changed, and nothing to migrate.
