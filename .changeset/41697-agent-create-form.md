---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(studio): a new AI agent is written in one sitting, with no stand-in instructions

Clause-②: no
Metadata-protocol: none

Studio's New AI Agent page now offers the Skills and Write-back rows before the first save, beside name, role, description, active and instructions, so an agent is named, instructed, given skills and a write-back target in one sitting. The Instructions box starts empty with an example shown as a placeholder (translated in every shipped locale of the platform form pack); the create template's English sentence is no longer filled in as a real value or saved, and a blank Instructions refuses the save, naming the row. The Role row no longer shows a required star: the key is optional and defaults to "A helpful assistant.", as its help text says. A form row's declared `placeholder` is now drawn in Studio's text and multi-line inputs. Every object picker in a metadata form (`ref:object`) lists the platform's own objects (served `isSystem: true`) after the other objects, under a "System objects" heading; they stay pickable. The agent schema and what publish accepts are unchanged.
