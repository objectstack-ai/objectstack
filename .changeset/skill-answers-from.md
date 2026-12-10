---
'@objectstack/spec': minor
'@objectstack/lint': minor
---

feat(ai): a skill says where the text its answers rest on is stored (`answersFrom`)

Clause-②: yes (widening)
Metadata-protocol: added

For an assistant whose subject is documents (policies, manuals, contracts), not the app's records:

```ts
defineSkill({
  name: 'handbook_qa',
  label: 'Handbook',
  instructions: 'Answer from the handbook, citing its sections.',
  tools: ['search_knowledge', 'query_records', 'get_record'],
  answersFrom: [{ object: 'acme_handbook', fields: ['body'] }],
});
```

- **`@objectstack/spec`.** `SkillSchema.answersFrom?: { object, fields[] }[]`. The in-product ask agent then gives no answer until the turn has searched the knowledge base or read one of those fields. It is a rule about evidence, never access. A skill that declares it must bind `search_knowledge`; without the binding it is refused at parse, located on `tools`. Read by the cloud agent runtime only. Absent: as before.
- **`@objectstack/lint`.** `ai-skill-answers-from-unknown` (warning): an entry names an object or a field the stack does not define.
