---
'@objectstack/skills': patch
---

docs(skills): the automation skill says an assignment rule tells nobody, and gives the creation flow that tells the person it picked

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

`skills/objectstack-automation/references/examples-flows.md` § Assignment rules gains the recipe. An assignment rule writes `owner_id` and `queue` and nothing else, and no key on a rule or an entry notifies, so the person a `round_robin` or `least_loaded` entry picks is told by a flow on the object's creation: a `record-after-create` start node with the condition `!isBlank(record.owner_id) && record.owner_id != record.created_by`, then a `notify` to `record.owner_id`. A parked record (an entry with no `strategy`, or a queue nobody staffs) has no owner, so nobody is told; a signed-in creator owns what they file and is not told of it. The section links the guide's whole flow.

No runtime or contract change: the skill now teaches what the platform already does. One eval case in `evals/flows-triggers-approvals.json` asks for the routing and the notice together, and fails an answer that puts a notify key on the rule. Eval 12 of the same file (round-robin routing plus a queue sign-off) stops forbidding `record-after-create`, the trigger the section now teaches for the notice, and forbids `owner_id:` instead, the key a flow writes when it routes the record itself. Its case hash is new, so `skill-evals --regrade` sets it apart from a round recorded before this change: compare it across rounds only after a re-run.

The recipe is paid for in the same file by cutting sentences `SKILL.md` already says: the file goes from 26505 to 26508 bytes and stays at its token ceiling.
