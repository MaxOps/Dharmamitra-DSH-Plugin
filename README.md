# DharmaMitra Deepseek Harness Plugin

Adds three model-facing tools and one workflow skill that drive the public, unauthenticated DharmaMitra and DharmaNexus APIs. It is the DeepSeek Harness counterpart of the DharmaMitra Claude Code starter pack, packaged as a profile bundle instead of a project checkout.

## What it adds

| Contribution | Kind | What it does |
|---|---|---|
| `dharmamitra_translate` | tool | Synthesises one translation from the Tibetan, Chinese, Pali, and/or Sanskrit witnesses of a passage. Accepts a rolling document context and a verbatim style instruction. |
| `dharmamitra_search` | tool | Searches the canonical corpus (Kangyur, Tengyur, Taishō, Pali Nikāyas, Sanskrit critical editions) by meaning or exact text; returns segment numbers, metadata, and reading-room links. |
| `dharmamitra_nexus` | tool | Reads DharmaNexus precomputed intertextuality: corpus-map browsing and metadata (`menu`), segment-level parallels (`matches`), and whole-text intersection tables (`table`, with optional census pagination). |
| `dharmamitra` | skill | Workflow guidance: chunking and context threading for long translations, triage of parallel hits, variant/emendation conventions, intertextuality census rules, and citation rules. |

## Use it

Ask for a translation, parallel search, or intertextuality question in any session in this profile. The agent loads the `dharmamitra` skill for the procedure and calls the tools directly. No account, key, or local script checkout is required; only network access to `dharmamitra.org`.

Example prompts:

- "Translate `sources/vajracchedika.bo.txt` into English, preserving the 84000 register, and write it to `output/translations/`."
- "Find semantic parallels for this Sanskrit passage and list the canonical sources."
- "Map the intertextual overlaps of `SA_T07_vakobhau` across the Tengyur, and confirm the census with `all`."

## Limits

- Public endpoints, so latency varies: 3–8 s for a typical translation, up to ~60 s for a long passage, and the table census can take tens of seconds on a densely connected text.
- `table` reads one 100-row page unless `all` is set; the tool caps a census at 40 pages and reports truncation.
- `menu` without a `query` returns collection and category counts only; pass a substring or a filename for details.
- No local corpus index: filename discovery goes through the live `menu` action, not `identify-text.py`.
- The plugin needs network access at call time and does not cache responses.

## Files

`index.js` registers the tools and reads the skill body from `skills/dharmamitra.md`; `cordis.patch.yml` inserts the plugin row; `locale/en.json`, `docs/DETAIL.md`, and `icon.svg` supply the Plugin Manager display metadata.
