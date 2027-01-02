---
'@objectstack/spec': minor
'@objectstack/mcp': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

A skill can mark a bound tool as one it can do without, so an MCP connection that lacks it is still offered the skill.

Clause-②: yes
Metadata-protocol: added

A skill's prompt is withheld from an MCP connection that does not serve every tool the skill binds. That also withheld a skill that only prefers a tool: one that binds `search_knowledge`, which MCP lists only where an embedder is configured, was offered by no connection of a default installation.

`optionalTools` on a skill names the entries of its `tools` the skill can do without:

```ts
defineSkill({
  name: 'handbook_qa',
  label: 'Handbook',
  instructions:
    'To find an article: if search_knowledge is in your tool list, search with it. '
    + 'Otherwise call query_records on help_article with words from the question.',
  tools: ['query_records', 'search_knowledge'],
  optionalTools: ['search_knowledge'],
});
```

- **The offer.** `prompts/list` and `prompts/get` offer the skill where only marked tools are missing. A missing tool that is not marked still withholds it, and the withheld message names only such tools.
- **`tools` is unchanged.** It stays the whole binding. An entry of `optionalTools` that is not in `tools` is refused, and so is `get_record_context` on a skill that sets `context`, whose prompt tells the model to call it.
- **`os validate`.** `ai-skill-tool-unresolved` no longer warns that no MCP connection serves a marked tool. A name that resolves nowhere is still reported.
- **Studio.** The skill form has an Optional Tools row.

A skill without the key is offered exactly as before. `optionalSkillTools` (`@objectstack/spec/ai`) reads the marks off a skill.
