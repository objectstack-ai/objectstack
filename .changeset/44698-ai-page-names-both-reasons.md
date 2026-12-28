---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the AI page no longer tells a person without access that the system has no AI assistant

Clause-②: no
Metadata-protocol: none

The console asks the server which assistants this person may use, and gets the same empty list on a system without AI and for a person whom no administrator has given access, for example a person without an AI seat on an Enterprise installation. The page always answered "This deployment doesn't have an AI assistant enabled", so that person read that nobody has AI while colleagues were using it.

It now names both reasons: "This account can't use the AI assistant: an administrator hasn't given it access, or AI isn't enabled on this system. Everything else works as usual." The text changes in every language of the console. When the AI service cannot be reached, the page still says that and offers to try again.
