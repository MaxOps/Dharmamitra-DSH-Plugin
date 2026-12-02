# DharmaMitra

DharmaMitra brings the public DharmaMitra translation and search APIs, and the DharmaNexus intertextuality layer, into DeepSeek Harness. It is the DeepSeek Harness counterpart of the DharmaMitra Claude Code starter pack: the same three capabilities, delivered as profile tools plus a workflow skill instead of a project checkout with shell wrappers.

## Functionality

- **Translation.** `dharmamitra_translate` sends the witnesses of one passage — Tibetan, Chinese, Pali, and/or Sanskrit — to the cat-translate endpoint and returns one synthesised translation. A `context` field carries the prior translated chunks of the same document and the glossary, and `style_instruction` is read verbatim as an instruction to the translator, so terminology and register stay stable across a long text.
- **Canonical search.** `dharmamitra_search` queries the canonical corpus by meaning (`semantic`), exact text (`regular`), or a cross-script fallback (`semantic_only`), and returns segment numbers, corpus metadata, summaries, and reading-room links. It also performs direct segment lookups through `segmentnr`.
- **Intertextuality.** `dharmamitra_nexus` reads precomputed DharmaNexus data: `menu` browses the corpus map and resolves a description to a filename; `matches` traces a segment outward to its parallels; `table` maps a whole text's overlaps, with server-side filters and an optional complete census.
- **Workflow skill.** A `dharmamitra` skill documents chunking and context threading for long translations, parallel triage and variant conventions for critical editions, intertextuality census rules, and citation defaults. The agent loads it when a task matches.

## Usage

Ask in a normal session, for example: translate a Tibetan passage with your glossary and a hyper-literal style; find semantic parallels for a Sanskrit verse; or map what the Abhidharmakośabhāṣya overlaps across the Tengyur. The agent calls the tools and writes output to the workspace using the ordinary filesystem tools.

The plugin needs network access to `dharmamitra.org` at call time. No account, API key, or local script checkout is required.

## Limits

- The endpoints are public and unauthenticated, so latency is not under the plugin's control: typically 3–8 seconds for a translation, up to about 60 seconds for a long passage, and a census table can take tens of seconds on a densely connected text.
- `table` reads one 100-row page unless `all` is requested; a census stops after 40 pages and reports truncation. A single page must not be read as a complete count.
- `menu` without a `query` returns collection and category totals; file lists appear only for a query, and a filename resolves that file's metadata.
- Zero rows from a correctly identified text does not prove that no relationship exists: some texts have no precomputed overlaps.
- There is no local corpus index, so filename discovery uses the live `menu` action rather than the starter pack's offline `identify-text.py`.
- Responses are not cached; repeated calls repeat the network request.
