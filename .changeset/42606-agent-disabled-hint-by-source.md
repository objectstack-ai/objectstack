---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the hint on a switched-off agent names the switch that is off

Clause-②: no
Metadata-protocol: none

On an agent's page in Studio, Test run and Background told the administrator to switch a disabled agent back on "in the agent list", whichever switch had turned it off. An agent has two such switches: "Agent switch" at the top of the Details tab, for the whole environment, and the AI employees page, for one organization.

- "Agent switch" off: both tabs point at it, and say to go to the AI employees page as well if the agent still counts as disabled afterwards.
- "Agent switch" on: both tabs point at the AI employees page.
- The switch not read yet, or its read failed: both tabs name the two places and say the agent runs only when it is on in both.

A refused run has no reason of its own for a definition whose "Active" is off, so Test run looks at that before the two switches:

- "Active" off in the published version, or in the saved draft for a draft run: Test run says so and points at "Active" in the form. With "Agent switch" off as well, it names both.
- What that definition says is not known, as when "Active" was changed in the form and not saved before a draft run: Test run names all three places and does not say which one is off.

The new sentences are in English and Chinese.
