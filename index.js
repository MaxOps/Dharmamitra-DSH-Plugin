/**
 * DharmaMitra plugin: multi-witness translation, canonical parallel search, and
 * DharmaNexus intertextuality over the public, unauthenticated DharmaMitra APIs.
 *
 * The bundle also registers a `dharmamitra` skill that carries the workflow
 * guidance (chunking, context threading, triage, citation rules) the tools
 * assume. Both contributions are global: every session in the profile gets the
 * tools and the skill on its next model step.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const name = 'dharmamitra'
export const inject = ['tools', 'skills']

const HERE = dirname(fileURLToPath(import.meta.url))
const ORIGIN = (process.env.DHARMAMITRA_ORIGIN ?? 'https://dharmamitra.org').replace(/\/+$/, '')
const SKILL_PATH = join(HERE, 'skills', 'dharmamitra.md')

const FOCUS = ['equal', 'tibetan', 'chinese', 'pali', 'sanskrit']
const SEARCH_TYPES = ['regular', 'semantic', 'semantic_only']
const SEARCH_LANGS = ['auto', 'bo', 'sa', 'zh', 'pa', 'all']
const MENU_LANGS = ['sa', 'bo', 'zh', 'pa']
const TABLE_PAGE_SIZE = 100
const TABLE_MAX_PAGES = 40
const MAX_RENDER_ROWS = 40
const MAX_TEXT_CHARS = 1200

/** POST a JSON body and decode the JSON response with a bounded timeout. */
async function postJson(pathname, body, timeoutMs = 120_000) {
  const response = await fetch(`${ORIGIN}${pathname}`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`DharmaMitra ${pathname} returned HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ''}`)
  }
  return response.json()
}

/** GET a JSON resource with a bounded timeout. */
async function getJson(pathname, timeoutMs = 90_000) {
  const response = await fetch(`${ORIGIN}${pathname}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`DharmaMitra ${pathname} returned HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ''}`)
  }
  return response.json()
}

/** Bound one passage so a single render cannot consume a whole context window. */
function clip(text, limit = MAX_TEXT_CHARS) {
  const value = String(text ?? '')
  return value.length <= limit ? value : `${value.slice(0, limit)}… [${value.length - limit} more characters]`
}

/** Collapse the segment arrays the Nexus endpoints return into one string. */
function joinPassage(parts) {
  if (!Array.isArray(parts)) return ''
  return parts.map(part => String(part?.text ?? '')).join(' ')
}

/** Trim one /primary/ hit to the fields worth spending context on. */
function trimPrimaryHit(hit) {
  return {
    segmentnr: String(hit?.segmentnr ?? ''),
    all_segmentnrs: Array.isArray(hit?.all_segmentnrs) ? hit.all_segmentnrs.map(String) : [],
    lang: String(hit?.lang ?? ''),
    source: String(hit?.source ?? ''),
    title: String(hit?.title ?? ''),
    text: String(hit?.text ?? ''),
    summary: String(hit?.summary ?? ''),
    src_link: String(hit?.src_link ?? ''),
  }
}

/** Trim one Nexus match (segment-level parallel) to its evidence fields. */
function trimMatch(match) {
  return {
    root_segnr: String(match?.root_segnr ?? ''),
    par_segnr: String(match?.par_segnr ?? ''),
    score: Number(match?.score ?? 0),
    par_length: Number(match?.par_length ?? 0),
    par_text_name: String(match?.par_full_names?.text_name ?? ''),
    par_display: String(match?.par_full_names?.display_name ?? ''),
    root_text: String(match?.root_text ?? ''),
    par_text: String(match?.par_text ?? ''),
  }
}

/** Trim one Nexus table row (whole-text intersection) to its evidence fields. */
function trimTableRow(row) {
  return {
    root_segnr_range: String(row?.root_segnr_range ?? ''),
    par_segnr_range: String(row?.par_segnr_range ?? ''),
    score: Number(row?.score ?? 0),
    root_length: Number(row?.root_length ?? 0),
    par_length: Number(row?.par_length ?? 0),
    src_lang: String(row?.src_lang ?? ''),
    tgt_lang: String(row?.tgt_lang ?? ''),
    par_text_name: String(row?.par_full_names?.text_name ?? ''),
    par_display: String(row?.par_full_names?.display_name ?? ''),
    root_text: joinPassage(row?.root_fulltext),
    par_text: joinPassage(row?.par_fulltext),
  }
}

/** Group rows by target text and rank the groups by number of parallels. */
function aggregate(rows, includeLanguage) {
  const groups = new Map()
  for (const row of rows) {
    const text = row.par_text_name || row.par_display || 'unknown'
    const group = groups.get(text) ?? {
      text,
      display: row.par_display || '',
      ...(includeLanguage ? { tgt_lang: row.tgt_lang || '' } : {}),
      parallels: 0,
      max_score: 0,
      total_par_length: 0,
    }
    group.parallels += 1
    group.max_score = Math.max(group.max_score, row.score)
    group.total_par_length += row.par_length
    groups.set(text, group)
  }
  return [...groups.values()].sort((a, b) => b.parallels - a.parallels)
}

/** Fetch one Nexus table page, backing off on failures such as HTTP 429. */
async function fetchTablePage(body, page) {
  let lastError
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const rows = await postJson('/api-db/table-view/table/', { ...body, page }, 90_000)
      if (!Array.isArray(rows)) throw new Error('unexpected response: expected a row array')
      return rows
    } catch (error) {
      lastError = error
      if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
    }
  }
  throw lastError
}

/** Render the compact corpus map, optionally restricted to a substring query. */
async function runMenu(args) {
  const language = args.language
  if (!MENU_LANGS.includes(language)) throw new Error(`menu requires language ${MENU_LANGS.join('|')}`)
  const data = await getJson(`/api-db/menudata/?language=${encodeURIComponent(language)}`)
  const collections = Array.isArray(data?.menudata) ? data.menudata : []

  if (typeof args.filename === 'string' && args.filename.trim() !== '') {
    const target = args.filename.trim()
    for (const collection of collections) {
      for (const category of collection.categories ?? []) {
        for (const file of category.files ?? []) {
          if (file?.filename === target) {
            return {
              mode: 'menu-meta',
              language,
              filename: target,
              displayName: String(file.displayName ?? ''),
              metadata: String(file.raw_metadata ?? ''),
            }
          }
        }
      }
    }
    throw new Error(`no file "${target}" in the ${language} corpus map; confirm the filename first`)
  }

  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
  if (query === '') {
    const summary = collections.map(collection => ({
      collection: String(collection.collection ?? ''),
      collectionDisplayName: String(collection.collectiondisplayname ?? ''),
      categories: (collection.categories ?? []).map(category => ({
        category: String(category.category ?? ''),
        categoryDisplayName: String(category.categorydisplayname ?? ''),
        files: Array.isArray(category.files) ? category.files.length : 0,
      })),
    }))
    return {
      mode: 'menu',
      language,
      collections: summary,
      totalFiles: summary.reduce((total, collection) => total + collection.categories.reduce((sum, category) => sum + category.files, 0), 0),
      files: [],
      truncated: false,
    }
  }

  const files = []
  for (const collection of collections) {
    for (const category of collection.categories ?? []) {
      for (const file of category.files ?? []) {
        const displayName = String(file?.displayName ?? '')
        const filename = String(file?.filename ?? '')
        if (`${displayName} ${filename}`.toLowerCase().includes(query)) {
          files.push({ filename, displayName, collection: String(collection.collection ?? ''), category: String(category.category ?? '') })
        }
      }
    }
  }
  return { mode: 'menu', language, collections: [], totalFiles: files.length, files: files.slice(0, 200), truncated: files.length > 200 }
}

/** Render segment-level parallels for one or more segment numbers. */
async function runMatches(args) {
  const segmentNrs = Array.isArray(args.segment_nrs) ? args.segment_nrs.map(value => String(value).trim()).filter(Boolean) : []
  if (segmentNrs.length === 0) throw new Error('matches requires at least one segment number such as SA_K02_sspp2_3u:7287')
  const data = await postJson('/api-db/matches/', { segment_nrs: segmentNrs }, 90_000)
  const matches = (Array.isArray(data?.matches) ? data.matches : []).map(trimMatch)
  if (args.agg === true) {
    return { mode: 'matches', aggregated: aggregate(matches, false), count: matches.length, matches: [] }
  }
  return { mode: 'matches', aggregated: null, count: matches.length, matches: matches.slice(0, 200), truncated: matches.length > 200 }
}

/** Render the whole-text intersection table, optionally as a complete census. */
async function runTable(args) {
  const filename = typeof args.filename === 'string' ? args.filename.trim() : ''
  if (filename === '') throw new Error('table requires a Nexus filename such as SA_T07_vakobhau; confirm it with the menu action first')

  const filters = {
    par_length: Number.isFinite(args.par_length) ? args.par_length : 30,
    score: Number.isFinite(args.score) ? args.score : 0,
    languages: Array.isArray(args.languages) && args.languages.length > 0 ? args.languages.map(String) : ['all'],
    include_files: Array.isArray(args.include_files) ? args.include_files.map(String) : [],
    exclude_files: Array.isArray(args.exclude_files) ? args.exclude_files.map(String) : [],
    include_categories: Array.isArray(args.include_categories) ? args.include_categories.map(String) : [],
    exclude_categories: Array.isArray(args.exclude_categories) ? args.exclude_categories.map(String) : [],
    include_collections: Array.isArray(args.include_collections) ? args.include_collections.map(String) : [],
    exclude_collections: Array.isArray(args.exclude_collections) ? args.exclude_collections.map(String) : [],
  }
  const body = {
    filename,
    filters,
    page: Number.isFinite(args.page) && args.page > 0 ? Math.floor(args.page) : 0,
    sort_method: args.sort_method === 'length' ? 'length' : 'position',
    folio: '',
  }

  let rows = []
  let pages = 1
  let truncated = false
  if (args.all === true) {
    let page = body.page
    for (;;) {
      const pageRows = await fetchTablePage(body, page)
      rows.push(...pageRows.map(trimTableRow))
      if (pageRows.length < TABLE_PAGE_SIZE) break
      if (pages >= TABLE_MAX_PAGES) {
        truncated = true
        break
      }
      page += 1
      pages += 1
      await new Promise(resolve => setTimeout(resolve, 400))
    }
  } else {
    const pageRows = await fetchTablePage(body, body.page)
    rows = pageRows.map(trimTableRow)
    truncated = pageRows.length >= TABLE_PAGE_SIZE
  }

  if (args.agg === true) {
    return { mode: 'table', filename, aggregated: aggregate(rows, true), count: rows.length, pages, truncated, rows: [] }
  }
  return { mode: 'table', filename, aggregated: null, count: rows.length, pages, truncated, rows: rows.slice(0, 400) }
}

/** Render the translate tool result. */
function renderTranslation(value) {
  return [{ type: 'text', text: value.translation }]
}

/** Render up to a bounded number of search hits with their citation links. */
function renderSearch(value) {
  const blocks = value.results.map((hit, index) => {
    const lines = [
      `${index + 1}. ${hit.segmentnr} [${hit.lang}] ${hit.title}`,
      `   source: ${hit.source}`,
      `   link: ${hit.src_link}`,
    ]
    if (hit.summary) lines.push(`   summary: ${clip(hit.summary, 400)}`)
    lines.push(`   text: ${clip(hit.text)}`)
    return { type: 'text', text: lines.join('\n') }
  })
  if (blocks.length === 0) return [{ type: 'text', text: 'No canonical passages matched.' }]
  return blocks
}

/** Render the menu result: counts, file hits, or one file's metadata. */
function renderMenu(value) {
  if (value.mode === 'menu-meta') {
    return [{ type: 'text', text: `${value.filename} — ${value.displayName}\n\n${value.metadata}` }]
  }
  if (value.files.length > 0) {
    const lines = value.files.map(file => `${file.filename}\t${file.displayName} (${file.collection}/${file.category})`)
    return [{ type: 'text', text: lines.join('\n') + (value.truncated ? '\n… truncated; narrow the query.' : '') }]
  }
  const lines = []
  for (const collection of value.collections) {
    for (const category of collection.categories) {
      lines.push(`${collection.collection} / ${category.category} (${category.categoryDisplayName}): ${category.files} files`)
    }
  }
  return [{ type: 'text', text: `${value.language} corpus map — ${value.totalFiles} files\n\n${lines.join('\n')}\n\nPass a query substring to list matching filenames, or a filename to read one file's metadata.` }]
}

/** Render matches/table as an aggregate census or bounded evidence rows. */
function renderNexus(value) {
  if (value.mode === 'menu') return renderMenu(value)
  if (value.mode === 'menu-meta') return renderMenu(value)

  if (value.aggregated) {
    const lines = value.aggregated.slice(0, MAX_RENDER_ROWS).map(row => {
      const language = row.tgt_lang ? `${row.tgt_lang} ` : ''
      return `${row.parallels}\t${language}${row.display || row.text}\tmax score ${row.max_score}\t${row.total_par_length} chars`
    })
    const head = `${value.count} rows across ${value.aggregated.length} target texts${value.pages > 1 ? ` (${value.pages} pages)` : ''}${value.truncated ? ' — truncated' : ''}`
    return [{ type: 'text', text: `${head}\n\n${lines.join('\n')}` }]
  }

  const rows = (value.mode === 'matches' ? value.matches : value.rows).slice(0, MAX_RENDER_ROWS)
  const blocks = rows.map(row => {
    const citation = value.mode === 'matches'
      ? `${row.par_segnr || '?'} · ${row.par_display || row.par_text_name}`
      : `${row.par_segnr_range || '?'} · ${row.par_display || row.par_text_name}`
    return {
      type: 'text',
      text: `score ${row.score} · par_length ${row.par_length} · ${citation}\n   root: ${clip(row.root_text || row.root_segnr_range || '')}\n   par:  ${clip(row.par_text || row.par_segnr_range || '')}`,
    }
  })
  if (blocks.length === 0) {
    return [{ type: 'text', text: 'No rows returned. Confirm the filename or segment number; a correctly identified text can still have no precomputed overlaps.' }]
  }
  return blocks
}

/** Register the DharmaMitra workflows as one model-invocable skill. */
function registerSkill(ctx) {
  const content = readFileSync(SKILL_PATH, 'utf8')
  ctx.skills.register({
    name: 'dharmamitra',
    description: 'Work with classical Buddhist texts through the public DharmaMitra and DharmaNexus APIs: multi-witness translation (Tibetan, Chinese, Pali, Sanskrit → English or another target), canonical parallel and variant search, and intertextuality mapping.',
    whenToUse: 'Use when translating or researching canonical Buddhist texts, building a critical apparatus, tracing quotations or parallels, or when the user names DharmaMitra or DharmaNexus. Not for single-word glosses, OCR, or transliteration.',
    content,
    source: 'bundled',
    provider: 'dsh-dharmamitra',
    invocation: { modelInvocable: true, userInvocable: true },
    resourceBase: { kind: 'directory', path: join(HERE, 'skills') },
  })
}

/** Author the three model-facing tools. */
function registerTools(ctx) {
  ctx.tools.register({
    name: 'dharmamitra_translate',
    description: 'Translate a passage of classical Buddhist text from one or more canon-language witnesses (Tibetan, Chinese, Pali, Sanskrit) into a target language. Returns one synthesised translation that weighs the supplied witnesses against each other. Use several witnesses only when they carry the same passage; for one source, still works but the synthesis adds little. Typical latency 3-8 seconds; up to about 60 seconds for long passages.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        input_tibetan: { type: 'string', description: 'Tibetan witness: Unicode or Wylie, one sentence per line.' },
        input_chinese: { type: 'string', description: 'Classical Chinese witness, one sentence per line.' },
        input_pali: { type: 'string', description: 'Pali witness in IAST or Roman', },
        input_sanskrit: { type: 'string', description: 'Sanskrit witness in Devanagari or IAST, one sentence per line.' },
        context: { type: 'string', description: 'Glossary, named-entity decisions, register notes, and the prior translated chunks of this same document (keep to about 400 words). This is the field that keeps terminology and voice stable across a long text.' },
        focus: { type: 'string', enum: FOCUS, description: 'Witness whose reading the translation should favour. Defaults to equal.' },
        target_language: { type: 'string', description: 'Free-form language label such as "english", "german", or "modern chinese". Defaults to english.' },
        style_instruction: { type: 'string', description: 'Prose read verbatim as a translator instruction, for example "fluent and readable, modern English prose, omit technical glosses" or "hyper-literal: preserve every Sanskrit compound, give the original term in parentheses". Defaults to balanced.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          translation: { type: 'string' },
          targetLanguage: { type: 'string' },
          focus: { type: 'string' },
        },
        required: ['translation', 'targetLanguage', 'focus'],
      },
      render: (_args, value) => renderTranslation(value),
    },
    timeoutMs: 130_000,
    async execute(args) {
      const body = {
        input_tibetan: String(args.input_tibetan ?? ''),
        input_chinese: String(args.input_chinese ?? ''),
        input_pali: String(args.input_pali ?? ''),
        input_sanskrit: String(args.input_sanskrit ?? ''),
        context: String(args.context ?? ''),
        focus: FOCUS.includes(args.focus) ? args.focus : 'equal',
        target_language: String(args.target_language ?? '').trim() || 'english',
        style_instruction: String(args.style_instruction ?? '').trim() || 'balanced',
      }
      if (![body.input_tibetan, body.input_chinese, body.input_pali, body.input_sanskrit].some(value => value.trim() !== '')) {
        throw new Error('provide at least one of input_tibetan, input_chinese, input_pali, input_sanskrit')
      }
      const data = await postJson('/api-search/cat-translate/v1/translate', body)
      const translation = typeof data?.translation === 'string' ? data.translation : ''
      if (translation.trim() === '') throw new Error('the endpoint returned an empty translation')
      return { translation, targetLanguage: body.target_language, focus: body.focus }
    },
  })

  ctx.tools.register({
    name: 'dharmamitra_search',
    description: 'Search the canonical Buddhist corpus (Kangyur, Tengyur, Taishō, Pali Nikāyas, Sanskrit critical editions) for passages by meaning or by exact text. Returns matched passages with canonical segment numbers, corpus metadata, and reading-room links to cite verbatim. Use regular search for proper names and exact phrases, semantic search for meaning, and semantic_only when the query script does not match the filtered script.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        search_input: { type: 'string', description: 'Query in any canon language, English, or romanized form. For a direct segment lookup, repeat the segment number here as a placeholder.' },
        search_type: { type: 'string', enum: SEARCH_TYPES, description: 'semantic (default), regular for lexical or exact-phrase lookups, or semantic_only for cross-script queries the lexical path would misread.' },
        filter_source_language: { type: 'string', enum: SEARCH_LANGS, description: 'Restrict the matched passage language. Defaults to auto.' },
        filter_target_language: { type: 'string', enum: SEARCH_LANGS, description: 'Restrict the language of the matched parallels. Defaults to all.' },
        max_depth: { type: 'integer', description: 'Result cap. Defaults to 30, the agent-tuned value; raise it only on an explicit request.' },
        segmentnr: { type: 'string', description: 'Direct segment lookup such as BO_K01_D0006:42b-3. When set, the search query is ignored but search_input is still required.' },
      },
      required: ['search_input'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { results: { type: 'array', items: { type: 'object', additionalProperties: true } } }, required: ['results'] },
      render: (_args, value) => renderSearch(value),
    },
    timeoutMs: 90_000,
    async execute(args) {
      const searchInput = String(args.search_input ?? '').trim()
      if (searchInput === '') throw new Error('search_input is required')
      const segmentnr = typeof args.segmentnr === 'string' ? args.segmentnr.trim() : ''
      const body = {
        search_input: searchInput,
        input_encoding: 'auto',
        search_type: SEARCH_TYPES.includes(args.search_type) ? args.search_type : 'semantic',
        semantic_type: 'both',
        filter_source_language: SEARCH_LANGS.includes(args.filter_source_language) ? args.filter_source_language : 'auto',
        filter_target_language: SEARCH_LANGS.includes(args.filter_target_language) ? args.filter_target_language : 'all',
        source_filters: segmentnr === '' ? null : { segmentnr },
        do_ranking: false,
        max_depth: Number.isInteger(args.max_depth) && args.max_depth > 0 ? Math.min(args.max_depth, 200) : 30,
      }
      const data = await postJson('/api-search/primary/', body, 60_000)
      const results = (Array.isArray(data?.results) ? data.results : []).map(trimPrimaryHit)
      return { results }
    },
  })

  ctx.tools.register({
    name: 'dharmamitra_nexus',
    description: 'Query DharmaNexus intertextuality data: map a whole text to everything in the canon it overlaps with (table), trace one segment outward to its precomputed parallels (matches), or browse and resolve the corpus map (menu). Table and matches answer what else quotes or shares this text; use them after establishing the exact filename or segment number.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['menu', 'matches', 'table'], description: 'menu browses the corpus map, matches traces segment-level parallels, table maps whole-text intersections.' },
        language: { type: 'string', enum: MENU_LANGS, description: 'Corpus language for action menu: sa, bo, zh, or pa.' },
        query: { type: 'string', description: 'For menu: case-insensitive substring over display names and filenames. Without it, menu returns collection/category counts only.' },
        filename: { type: 'string', description: 'Nexus filename. Required for table; for menu, resolves that file and returns its metadata (date estimate, summary, translations).' },
        segment_nrs: { type: 'array', items: { type: 'string' }, description: 'Segment numbers for matches, such as ["SA_K02_sspp2_3u:7287"].' },
        agg: { type: 'boolean', description: 'For matches and table: collapse rows into per-target-text counts with maximum score and total length, instead of individual rows.' },
        all: { type: 'boolean', description: 'For table: auto-paginate (100 rows per page, up to 40 pages) for a census. Without it, only one page is read; do not draw counts from that page.' },
        include_files: { type: 'array', items: { type: 'string' }, description: 'For table: keep only overlaps with these filenames.' },
        exclude_files: { type: 'array', items: { type: 'string' }, description: 'For table: drop these filenames.' },
        include_categories: { type: 'array', items: { type: 'string' }, description: 'For table: keep only these category labels.' },
        exclude_categories: { type: 'array', items: { type: 'string' }, description: 'For table: drop these category labels.' },
        include_collections: { type: 'array', items: { type: 'string' }, description: 'For table: keep only these collection labels.' },
        exclude_collections: { type: 'array', items: { type: 'string' }, description: 'For table: drop these collection labels.' },
        languages: { type: 'array', items: { type: 'string' }, description: 'For table: restrict parallels by language code, such as ["bo"] or ["sa","zh"]. Defaults to ["all"].' },
        par_length: { type: 'integer', description: 'For table: minimum parallel length in characters. Defaults to 30.' },
        score: { type: 'integer', description: 'For table: minimum match score. Defaults to 0.' },
        sort_method: { type: 'string', enum: ['position', 'length'], description: 'For table: sort rows by textual position (default) or by length.' },
        page: { type: 'integer', description: 'For table: zero-based page of 100 rows. Defaults to 0.' },
      },
      required: ['action'],
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => renderNexus(value) },
    timeoutMs: 240_000,
    async execute(args) {
      switch (args.action) {
        case 'menu': return runMenu(args)
        case 'matches': return runMatches(args)
        case 'table': return runTable(args)
        default: throw new Error('action must be menu, matches, or table')
      }
    },
  })
}

/**
 * Register the tools and the workflow skill. Both registrations are effects of
 * this plugin's fiber, so disabling or removing the bundle withdraws them.
 */
export function apply(ctx) {
  registerTools(ctx)
  registerSkill(ctx)
}
