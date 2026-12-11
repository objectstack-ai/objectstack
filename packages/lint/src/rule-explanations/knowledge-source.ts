// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Knowledge sources (`validate-knowledge-source.ts`) ──

const KNOWLEDGE_SOURCE_DOORS =
  'Judged by `os validate`, `os build` and `os lint`, and at the runtime publish gate for a ' +
  '`knowledge_source` write (Studio, the metadata API, MCP), with the same rule id and message, except that an ' +
  'object verdict at the gate names the remedy its author has. An error ' +
  'refuses the publish (ADR-0161 K4): a source over a missing object has nothing to index, a missing field ' +
  'indexes no text for that member, and a gated object is never searched for a caller the service judges.';

export const KNOWLEDGE_SOURCE_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-object-unknown',
  covers: 'why a knowledge source must name an existing object',
  paragraphs: [
    'A knowledge source (`knowledgeSources`, ADR-0161 K4) indexes the records of one object, `source.object`. ' +
      'An object nothing defines has no records, so the source is built empty and every search over it ' +
      'answers nothing, with no error anywhere.',
    'Defined means an object of this stack, of a package in the same artifact (`packages[]`), or, at the ' +
      'publish gate, an object the host serves. On the command line a platform object a known package ' +
      'registers (`sys_user`) is not judged when the stack does not carry its definition, and a name with a ' +
      'platform prefix that no known package registers is a warning, because a third-party package may still ' +
      'provide it. At the publish gate with no package stated, the source is judged against every object the ' +
      'host serves, so either one is an error there when the host does not serve it, worded for the ' +
      'organization\'s author: name an object the organization has, or install the package that provides it. ' +
      'When the publish gate states the package\'s closure (the package, the packages its manifest declares ' +
      'in `dependencies`, and platform objects), the closure keeps every `sys_` object the host serves, so a ' +
      '`sys_` name the host does not serve, known or not, is an error with no dependency to declare. A known ' +
      'platform object of another prefix (`cloud_`, `ai_`) is not judged there, because the closure keeps such ' +
      'an object only when its definition marks it a system object; any other object outside the closure is ' +
      'reported with the remedy to declare the dependency.',
    'On the command line a package the manifest declares in `dependencies` but the artifact does not carry ' +
      'is out of sight: its objects cannot be read there. So while the manifest declares such a dependency, ' +
      'an object the stack does not define is a warning, which clears when that dependency defines it (the ' +
      'publish gate judges the source against the package\'s closure, which holds the dependency\'s objects). ' +
      'With no such dependency it is an error, which clears only by naming an object that exists.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-field-unknown',
  covers: 'why each listed field must exist on the object',
  paragraphs: [
    'A source lists the fields whose text becomes each document (`source.content`) and the fields projected ' +
      'into a hit\'s metadata (`source.metadataFields`). A name the object does not define reads nothing on ' +
      'every record: the document is built without that text, or the metadata without that value.',
    'Defined means declared in the object\'s `fields` (an object extension of the same stack included) or ' +
      'addressable without a declaration: `id`, which the driver provisions, and the system columns the ' +
      'platform injects (`owner_id`, `created_at` and the rest) are read like any field. An object whose ' +
      'definition carries no readable field map is not judged.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-object-not-searchable',
  covers: 'why the API must serve the object for search',
  paragraphs: [
    'A knowledge search is a search over the object\'s records, so the knowledge service searches a source ' +
      'only when the API exposure serves its object for `search`: the decision `canServeApiOperation` in ' +
      '`@objectstack/spec/data` answers, the one every door serving object rows asks. `enable.apiEnabled: ' +
      'false` refuses it. So does an `enable.apiMethods` list that does not grant `list`, from which search ' +
      'derives (`search` itself is a retired list value the parse strips), or one that grants `list` beside ' +
      '`enable.searchable: false`. With no `apiMethods` list, `searchable: false` does not refuse it.',
    'To clear it, keep `enable.apiEnabled` true and, where the object declares `enable.apiMethods`, include ' +
      '`list` with `enable.searchable` not false; or index another object.',
    'This gate needs no caller, so it is judged here. The gates that need one (the object\'s package is not ' +
      'disabled, and the author may query every field the source serves) are asked when the source is saved, ' +
      'as its author.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-system-object-not-ai-readable',
  covers: 'why a system object source must opt into AI reads',
  paragraphs: [
    'A system object (a `sys_` name) is indexed and searched only when its own definition opts into AI reads ' +
      'with `enable.aiReadable: true`, the posture the MCP record tools take (`isAiReadExposed` in ' +
      '`@objectstack/spec/data`). The objects that store serialized metadata bodies are never opened, ' +
      'whatever they declare.',
    'The declaration belongs to the system object\'s author, not to the source: index a business object, or a ' +
      'system object that declares it.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-field-never-indexed',
  covers: 'why a credential-class or internal field is skipped',
  paragraphs: [
    'Embedding is egress: the text of every listed field is sent to the embedding provider and kept in an ' +
      'index outside the row store. So the index never carries a credential-class field (a `secret`, or a ' +
      '`password` the platform masks on read) or a field declared `internal: true`, even when the source ' +
      'names it (ADR-0161 K5). The member is skipped, and the documents read less than the list says.',
    'A warning, not a refusal: the rest of the source is indexed. Remove the member from `content` or ' +
      '`metadataFields`. Judged by `os validate`, `os build` and `os lint`, and at the runtime publish gate ' +
      'for a `knowledge_source` write, where it rides the advisories.',
  ],
};

export const KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-document-by-not-parent-link',
  covers: 'why a document unit must be a single parent link',
  paragraphs: [
    'A source\'s `documentBy` names its document unit: the field that links each indexed record to the parent ' +
      'record it is part of, such as the policy a clause belongs to. Record-level search then answers one hit ' +
      'per parent instead of one per record, read from the parent value each passage carries in its metadata.',
    'So the field must be a single-valued parent link: declared by the object, a `lookup` or `master_detail` ' +
      'field (a `user` field names a person, not a document), with a target the platform can read (its ' +
      '`reference`), not `multiple: true` (a record that names several parents belongs to no one document), and ' +
      'neither credential-class nor `internal`, because the index never stores such a field. It must also be ' +
      'listed in `metadataFields`; the schema refuses it otherwise.',
    'To clear it, name the lookup or master_detail field that points at each record\'s parent record, or remove ' +
      '`documentBy`. The same rule refuses the source when it is saved through the metadata API.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_AFFINITY_FIELD_NOT_CALLER_TARGET_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-affinity-field-not-caller-target',
  covers: 'why an affinity field must point at its caller fact',
  paragraphs: [
    'A source\'s `affinity` orders its hits for the person asking: each entry compares a field the index stores ' +
      'beside every passage with a fact about the caller, and moves the hits that match. `caller: \'user\'` compares ' +
      'the field with the caller\'s user id; `caller: \'business_unit\'` compares it with their primary business ' +
      'unit and each parent up to the root.',
    'So the field must hold that kind of id: for `user`, a `user` field or a lookup to `sys_user`; for ' +
      '`business_unit`, a lookup to `sys_business_unit`. A field that points at another object, or at none, holds ' +
      'a value that is never the caller\'s, so the entry matches no hit and the source is ordered exactly as if ' +
      'it were absent, with no error anywhere else. Only a field the object declares and `metadataFields` lists is ' +
      'judged; the schema refuses an unlisted one.',
    'To clear it, name a field that points at the object the caller fact names, or change `caller` to match the ' +
      'field. `nearest` orders by business unit only, so a `nearest` entry on a field that points at `sys_user` ' +
      'becomes a `boost` entry with `caller: \'user\'` and `places`. The same rule refuses the source when it is ' +
      'saved through the metadata API.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-where-field-unknown',
  covers: 'why each field a `where` reads must exist on the object',
  paragraphs: [
    'A source\'s `where` selects the records it indexes. Each condition key names a field, and so does each ' +
      '`{ $field }` comparand; a dotted path is judged on the field it starts from, and keys under `$and`, `$or` ' +
      'and `$not` are judged like the rest. A field the object does not define holds no value on any record, ' +
      'so the source would select its records by nothing.',
    'Defined means what `knowledge-source-field-unknown` reads: declared in the object\'s `fields`, or `id` and ' +
      'the system columns the platform injects (`owner_id`, `created_at` and the rest). A key that is no logical ' +
      'key of the filter (`$and`, `$or`, `$not`) is a field name, so an operator the filter does not know, such ' +
      'as `$nor`, is reported here rather than passed.',
    'To clear it, name a field of the object (check the spelling), or remove the condition from `where`. The ' +
      'same rule refuses the source when it is saved through the metadata API.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};

export const KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING_EXPLANATION: RuleExplanation = {
  rule: 'knowledge-source-follow-brings-nothing',
  covers: 'why each `expand.follow` member must be a lookup whose target the record tools serve',
  paragraphs: [
    'A source\'s `expand.follow` lists fields whose record a hit brings with it, one hop: for each member, the ' +
      'hit carries the object, id and title of the record that field points at, read as the person asking under ' +
      'every gate a read through the record tools passes.',
    'So the member must be a `lookup` or `master_detail` field with a `reference` the platform can read, and its ' +
      'target must be an object the record tools serve: one the API serves for `get`, and, for a system object, ' +
      'one whose definition declares `enable.aiReadable: true`. Any other member brings nothing for every caller, ' +
      'with no error anywhere else: a `user` field names a person and is not followed, a text field holds no ' +
      'record, and a target served to no caller is never read. Only a field the object declares and ' +
      '`metadataFields` lists is judged; the schema refuses an unlisted one.',
    'To clear it, name a lookup or master_detail field whose target is a business object, or a system object ' +
      'that opts into AI reads; declare the field\'s `reference`; or remove the member. The same rule refuses the ' +
      'source when it is saved through the metadata API.',
    KNOWLEDGE_SOURCE_DOORS,
  ],
};
