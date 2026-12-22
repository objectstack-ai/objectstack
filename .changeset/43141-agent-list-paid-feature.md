---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Additive only: `@object-ui/i18n` gains three Studio texts in English and Chinese (`engine.agentPlan.paidFeature`, `engine.agentPlan.upgrade`, `engine.agentPlan.listHint`), and no existing key or text changes.

On a plan without customer agents, Studio says so before anyone fills in the agent form (objectstack#43141).

- The AI agent list shows a "Paid feature" chip, and an "Upgrade plan" button in place of New. The button opens the host's upgrade page in a new tab; a host that serves no upgrade address gets no button.
- An empty list gives the plan as the reason, not "This type is read-only".
- The create page opened by its address shows the chip, the reason and the button above the form, and Save is held.
- Agents that already exist are still listed and still open.
- The console reads this from `features.customerAgents` in the runtime config. Only `false` withholds; a runtime that serves no key, such as a self-hosted one, does not change.
