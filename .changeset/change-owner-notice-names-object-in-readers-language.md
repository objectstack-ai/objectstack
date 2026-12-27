---
'@objectstack/core': patch
---

fix(core): the Change Owner notice names the object in the new owner's language

Clause-②: yes (widening)
Metadata-protocol: none

On a deployment whose default and fallback language is not English, a new owner who reads English got an English sentence with the object's name in the deployment's language: "You are now the owner of this 发票 record". The notice passed the object's label as a translation key, and a key falls back to the deployment's language before it reaches the label the object was written with.

The notice now names the object by its API name, and the messaging service reads the label as the metadata route serves it: "You are now the owner of this Invoice record". A reader of the deployment's language still reads the translated name. Notices already delivered keep the text they were stored with. Nothing to migrate.
