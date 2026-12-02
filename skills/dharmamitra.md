# DharmaMitra

The three tools `dharmamitra_translate`, `dharmamitra_search`, and `dharmamitra_nexus` call the public, unauthenticated DharmaMitra and DharmaNexus APIs. They need no account or key; they do need network access. Load this skill before a substantial translation or research task.

- `dharmamitra_translate` — synthesised multi-witness translation from Tibetan, Chinese, Pali, and/or Sanskrit into a target language.
- `dharmamitra_search` — meaning or exact-text search over the canonical corpus (Kangyur, Tengyur, Taishō, Pali Nikāyas, Sanskrit critical editions). Returns segment numbers, corpus metadata, and reading-room links.
- `dharmamitra_nexus` — precomputed intertextuality: a whole text's overlap map (`table`), one segment's parallels (`matches`), or the corpus map (`menu`).

## Translation

Translate chunk by chunk, never the whole document in one call. The endpoint synthesises the witnesses supplied for one passage; it is not a chunker.

1. Build a brief first: target language, register, terminology decisions, proper names. Keep it where later chunks can reread it.
2. Chunk on sentence boundaries, aiming for 3–5 sentences or about 80–150 source words. If the text has natural units (śloka, gāthā, sūtra section markers), use those. Never cut mid-sentence.
3. Format each witness with one sentence per line. The backend aligns sentences better and looks up better translation examples.
4. For every chunk pass:
   - every available witness of that chunk as `input_*`;
   - `context`: the last one or two translated chunks of this same document (quoted as published prose), then any user-supplied prior translation of adjacent passages, then glossary entries for terms in this chunk, then one sentence of register reminder. Keep it to about 400 words and drop from the bottom when short of room — the rolling translation already encodes the glossary decisions that mattered.
   - `focus`: `equal` unless the user nominated a base witness.
   - `style_instruction`: the brief's style line, written as prose. Useful shapes: `balanced`, `fluent and readable, modern English prose, omit technical glosses`, `academic register, IAST for Sanskrit names, footnote-style bracketed insertions`, or `hyper-literal: preserve every Sanskrit compound, give the original term in parentheses on first occurrence, no editorial smoothing`.
   - `target_language`: a label such as `english`, `german`, `french`, not an ISO code.
5. Append each chunk to the output document as source-then-translation, don't rewrite earlier chunks, and reread the tail before building the next context.
6. Pause every few chunks to report terminology or style drift and let the user correct it; write corrections into the brief before resuming.

If the user has only one witness, translation still works, but the multi-witness synthesis has nothing to weigh. For a short phrase or a single word, prefer a dictionary over a translation call.

## Parallel search and philology

1. Anchor the passage in `sources/` or from the user's message; note every language witness available.
2. Search with the passage text as `search_input`, `search_type: "semantic"`, `filter_source_language: "auto"` (or `"all"`), and the default `max_depth` of 30. For proper names, exact phrases, or a suspected reading, repeat with `search_type: "regular"`. If the query script does not match the filtered script, use `semantic_only`.
3. Triage hits by `source` and `title`: the same canonical passage often appears in several collections, and `summary` distinguishes a quotation in a commentary from the root text.
4. Compare witnesses against the anchor and record, with both segment numbers quoted: variant readings, possible emendations (state "read X for Y, supported by Z"), and lacunae or pluses.
5. For a direct citation lookup, pass `segmentnr` (the endpoint returns the matched segment only, not its neighbours).

## Intertextuality

1. Resolve the text first. `dharmamitra_nexus` with `action: "menu"`, a `language`, and a `query` substring lists candidate filenames; confirm the display name before using one. `filename` alone on a menu call returns that file's metadata, including date estimates and known translations.
2. For a whole text use `action: "table"`. Start without `agg` for one page of evidence rows, then with `agg: true` for per-target-text counts. A page is 100 rows: pass `all: true` before making any claim about how much or whether two texts relate, and use `include_files`/`include_categories`/`include_collections` (server-side filters) to focus a two-text question.
3. For one verse or segment use `action: "matches"` with `segment_nrs`; add `agg: true` to collapse a dense result into target-text counts.
4. Read `score` and `par_length` together: long plus high is substantive, short plus high is usually a stock phrase. Use `languages` and the `tgt_lang` column to distinguish translation from shared source, and treat direction of borrowing as a suggestion.
5. Zero rows is not evidence of no relationship. A correctly identified text can lack precomputed overlaps, and a mistyped filename silently returns nothing; confirm the identifier, then fall back to `dharmamitra_search` on the text's segments.
6. Where a parallel differs from the anchor, hand that segment pair to the philology workflow instead of asserting a variant from the table alone.

## Defaults and citation

- `max_depth: 30`, `do_ranking: false`, `focus: "equal"`, `style_instruction: "balanced"` unless the user asks otherwise.
- Cite the `src_link` returned by search verbatim; never construct a DharmaMitra URL. Keep the per-witness segment numbers in citations — they are the audit trail.
- Do not strip `summary` from search hits; it is often the only signal that a hit is a quotation in a commentary.
- Do not dump a whole census into a report. Lead with the aggregate shape, then quote the parallels that carry the argument.
