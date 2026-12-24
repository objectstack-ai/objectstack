---
'@objectstack/plugin-auth': patch
---

fix(auth): a refused team delete says why in the language of the console, not in English

Clause-②: no
Metadata-protocol: none

Deleting the last team of an organization is refused, and the message read "Unable to remove last team" in every console language. In the ten other shipped languages it now reads as a sentence in that language that also says what to do: create another team first. The other refusals of the team delete (a team or an organization that is not found, no permission, no active organization) read in that language too.

The server adds the sentence as `userMessage` beside the refusal's `code` and `message`, in the language the request's `Accept-Language` states. Status, `code` and `message` are unchanged, and a request in English gets the answer it got before.
