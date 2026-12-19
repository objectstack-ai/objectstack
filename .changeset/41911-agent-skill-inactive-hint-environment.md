---
'@object-ui/i18n': patch
---

fix(studio): the agent form's "switched off" skill hint names the environment for an agent in no app

Clause-②: no
Metadata-protocol: none

Studio's agent form flags a stored skill name that is switched off and says what to do about it. The hint said the skill is switched off "in this app" (本应用) for every agent. An agent bound to no app has the environment as its home: publishing it with a skill the environment holds switched off is refused, and a skill of the same name in an app or the platform does not take its place. The hint now says the skill is switched off in the agent's own app, or in this environment for an agent in no app, in English and Chinese. The publish door's refusal is unchanged.
