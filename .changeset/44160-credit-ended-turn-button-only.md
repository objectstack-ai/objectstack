---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): the notice under an answer that ended on its AI allowance no longer contradicts the answer

Clause-②: no
Metadata-protocol: none

When the server ends a turn on the AI allowance (turn end reason `credit_exhausted`), it writes what happened into the answer, in the person's language: whether something is left, and when the allowance resets. The notice above the composer then said "AI credits used up" in every case, which was wrong when something was left, and in an environment that counts a weekly allowance.

The notice now says nothing and keeps its button: "Top up credits" on a paid plan, "Upgrade plan" on Free. When no next step is known, it draws nothing.
