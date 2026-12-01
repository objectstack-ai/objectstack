---
'@objectstack/knowledge-turso': patch
'@objectstack/knowledge-pgvector': patch
---

fix(knowledge): the keyword leg keeps the letters and numbers of the CJK symbols block inside a term

Clause-②: no
Metadata-protocol: none

`keywordTerms` in `@objectstack/knowledge-turso` and `@objectstack/knowledge-pgvector` split a query at every character of the CJK symbols block (U+3000–303F) except 々, 〆 and 〇. The block also holds other letters and numbers: the vertical iteration mark 〻 (U+303B), the kana repeat marks 〱–〵 (U+3031–3035), the mark 〼 (U+303C) and the Hangzhou numerals 〡–〩 and 〸–〺 (U+3021–3029, U+3038–303A). Each of them cut the term it sat in, and a run of one character is dropped, so 「人〻」 gave no keyword term. Now only the members of the block that are neither a letter nor a number split terms: 「人〻」 is one piece, and 「第〢〣号」 gives 「第〢〣」, 「〢〣号」 and the pieces of two. 「、」, 「。」 and the brackets still split terms. The two stores keep one identical split class. Matching is unchanged. No index or fingerprint change, no reindex.
