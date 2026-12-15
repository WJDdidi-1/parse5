---
'parse5': patch
---

A CDATA section directly inside an SVG or MathML integration point (`desc`, `title`, `foreignObject`, `annotation-xml` with an HTML encoding, `mi`, `mo`, `mn`, `ms`, `mtext`) is now tokenized as text, as the HTML standard and browsers do, instead of as a bogus comment.

If you drive `Tokenizer` by hand, set `inForeignNamespace` in addition to `inForeignNode` to get CDATA sections; the tokenizer no longer reads `inForeignNode` for them.
