---
'@objectstack/plugin-auth': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(auth): the account doors refuse in the language of the console, not in English

Clause-②: no
Metadata-protocol: none

Four account refusals read English in every console language: a verification link that no longer works ("Invalid token"), a wrong current password on the profile page ("Invalid password"), an invitation for somebody who is already a member, and a new user whose email address is taken ("User already exists."). In the ten other shipped languages they now read as a sentence in that language, and so do the other refusals these four doors answer.

The server adds the sentence as `userMessage` beside the refusal's `code` and `message`, in the language the request's `Accept-Language` states. Status, `code` and `message` are unchanged. A request in English, or in a language that is not shipped, gets the answer it got before. A code without a sentence still shows the server's `message`.

In those ten languages, a wrong password on the change-password form now says that the current password is the wrong one, because the form also asks for a new one. The expired-password screen and the two-step setup show the same sentence.
