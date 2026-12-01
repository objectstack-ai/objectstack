---
'@objectstack/knowledge-turso': patch
'@objectstack/knowledge-pgvector': patch
---

fix(knowledge): the keyword leg keeps 々, 〆 and 〇 inside an unspaced run

Clause-②: no
Metadata-protocol: none

`keywordTerms` in `@objectstack/knowledge-turso` and `@objectstack/knowledge-pgvector` split a query at the whole CJK symbols block, so the iteration mark 々 (U+3005), the closing mark 〆 (U+3006) and the ideographic zero 〇 (U+3007) cut a run of Han text. With a run of one character dropped, 「人々」 gave no keyword term, and 「二〇二四年」 lost the pieces holding its first figure. The three marks now belong to an unspaced run: 「人々」 is one piece, 「二〇二四年」 gives 「二〇二」, 「〇二四」 and the rest. 「、」, 「。」 and the brackets still split terms. Matching is unchanged. On libSQL a piece is matched by the trigram index (three characters) or `LIKE` (two). On PostgreSQL a piece is matched as a substring, by `LIKE` when it holds no cased letter and by `ILIKE` otherwise. A piece made only of 〆 also counts as a substring term there, never as a `tsvector` word. No index or fingerprint change, no reindex.
