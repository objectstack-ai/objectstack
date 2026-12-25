---
'@object-ui/app-shell': patch
'@objectstack/types': patch
'@objectstack/runtime': patch
---

fix(app-shell,types): Studio's action panel offers only the flows a person may run, and the switched-off flow message names the menu entry it means

Clause-②: yes (widening) — `@objectstack/types` gains the exports `SELF_TRIGGERED_FLOW_TYPES` and `isElevatedSelfTriggered`
Metadata-protocol: none

- An action that runs a flow lists the flows to choose from in Studio. The list left in the flows the server refuses to every person who presses the button: a flow that runs as the system and starts on its own trigger (a record change, a schedule, or another flow). They are no longer offered. An action that already names one keeps it, under its own name.
- The "More fields" part of the action panel no longer draws the `overrides` declaration as a block of raw inputs. The platform writes it on an installed app's customized copy. A stored one is kept when another field is edited.
- The message a person reads when a flow an administrator switched off refuses to run now says where the switch is as Studio's menu names it: "under Automation > Flow in its package in Studio". It named a list "Automations", which no menu has. The code (`FLOW_DISABLED`) and the status are as before.
- `@objectstack/types` exports the rule both sides read: `SELF_TRIGGERED_FLOW_TYPES`, the flow types that start on their own trigger, and `isElevatedSelfTriggered`. The runtime reads it from there. What it refuses is unchanged.
