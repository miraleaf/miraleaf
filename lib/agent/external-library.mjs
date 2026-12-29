import { z } from 'zod'
import { HttpError } from '../model.mjs'
import { createFileProposals } from '../generated.mjs'
import { acting } from './identity.mjs'
import {
  CONCEPT_RELATIONS, CONCEPT_TYPES, GENERIC_CONCEPT, LINK_KINDS, SOURCE_KINDS, citeKey, fromText, normalizeArxiv, normalizeDoi, normalizeIsbn, normalizePmid,
  paperIdsInText, parseReferences, quoteMatch, titleKey, titleOverlap, toBibtex,
} from '../../shared/capture.js'
import { RESEARCH_TYPES, extractionAspects, extractionRules, suggestResearchType } from '../../shared/extraction.js'
import { describeProposal } from './proposal-view.mjs'
import { citationVersion } from './citation-version.mjs'
import { appendBib, bibEntries, bibliographyFile, replaceBibEntry, samePaper } from '../bibfile.mjs'
import { projectBib } from '../bibliography.mjs'
import { bibTitleKey, citeCommand, entryIssues, formatBib, isPreprint } from '../../shared/bibformat.js'
import { PAGES_LIMIT, recordAt } from '../citecheck.mjs'
import { citationFileInput, itemInput } from '../library.mjs'
import { zoteroKey, zoteroSource } from '../zotero-migration.mjs'
import { sourceFolderKey, sourceFolderTree } from '../library-folders.mjs'

/**
 * The library for agents that run elsewhere: find what was saved, cite it in
 * the paper, and keep the library in order — add, tag, sort into collections,
 * link, store reference lists, read the network they make.
 *
 * The server holds metadata only. A paper's text is read where its PDF is (the
 * caller's computer: sdk/miraleaf.mjs) and reaches these tools only as the
 * pages a call needs: a first page to identify a PDF, the reference pages to
 * parse a reference list, the pages answers were read from to check quotes.
 * No model runs here: what the built-in reading help and aspect extraction
 * asked DeepSeek, the calling agent answers itself and files with
 * library_annotate and library_apply_extraction.
 */

const drop = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length)))
const squash = text => String(text ?? '').normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '')
const clip = (text, max) => { const value = String(text ?? '').replace(/\s+/g, ' ').trim(); return value.length > max ? `${value.slice(0, max - 1)}…` : value }

/** An item as a list shows it; `key` is its identity (DOI, arXiv id or URL), which the local PDF store is keyed by. */
const brief = entry => drop({
  id: entry.id, collectionId: entry.collectionId, kind: entry.kind, title: entry.title,
  authors: entry.authors?.length > 8 ? [...entry.authors.slice(0, 8), 'et al.'] : entry.authors,
  year: (entry.date ?? '').slice(0, 4), venue: entry.venue, citeKey: entry.citeKey, arxiv: entry.ids?.arxiv, doi: entry.ids?.doi, url: entry.url,
  tags: entry.tags, key: entry.key, references: entry.referenceCount, conceptType: entry.kind === 'concept' ? entry.conceptType ?? 'topic' : undefined,
})

/** How well an item answers the terms (all must occur somewhere), and where. */
function matchItem(entry, terms, annotations) {
  const fields = [
    ['title', entry.title, 6], ['authors', (entry.authors ?? []).join(', '), 4], ['citeKey', entry.citeKey, 4], ['tags', (entry.tags ?? []).join(', '), 4],
    ['ids', [entry.ids?.arxiv, entry.ids?.doi, entry.url].filter(Boolean).join(' '), 3], ['note', entry.note, 3], ['venue', entry.venue, 2],
    ['abstract', entry.abstract ?? entry.excerpt, 2], ['quote', entry.quote, 2],
    ['answers', Object.values(entry.facets ?? {}).map(facet => facet.summary).join(' '), 2], ['annotations', annotations, 2],
  ].filter(field => field[1]).map(([name, text, weight]) => ({ name, text: String(text), lower: String(text).toLowerCase(), weight }))
  let score = 0
  const matched = new Set()
  for (const term of terms) {
    const hits = fields.filter(field => field.lower.includes(term))
    if (!hits.length) return null
    score += Math.max(...hits.map(hit => hit.weight)) + (hits.length - 1) * 0.5
    for (const hit of hits) matched.add(hit.name)
  }
  const long = fields.find(field => ['note', 'abstract', 'annotations', 'answers', 'quote'].includes(field.name) && terms.some(term => field.lower.includes(term)))
  let snippet
  if (long) {
    const at = Math.min(...terms.map(term => long.lower.indexOf(term)).filter(index => index >= 0))
    snippet = `${at > 90 ? '…' : ''}${clip(long.text.slice(Math.max(0, at - 90), at + 210), 300)}`
  }
  return { score, matched: [...matched], snippet }
}

// What a project's .bib files hold, and which of them is its own: lib/bibfile.mjs.
export { bibEntries }

const rulesFor = researchType => `How to extract evidence for this source:
- Read the source's full text when its PDF is at hand, page by page, without the reference list. Disclose when only the abstract is available.
- ${extractionRules(researchType)}
- Each answer: "summary" (2–4 sentences, names and technical terms in their original form), "concepts" (the named things, at most 6), and "evidence": 1–3 quotes copied verbatim from the text (8–40 words each) with their page. Every claim in a summary needs a quote.
- If the text does not state it, set "stated": false, leave concepts and evidence empty and say what is missing. Never guess.
- Concepts are specific, named, publicly identifiable things ("Wan2.2-A14B", "Plücker ray embedding", "ViPE", "VBench") with canonical names, and "family" for the family without size or variant ("Wan2.2" for "Wan2.2-I2V-A14B"). Never a description: "internal video data", "web videos", "a pretrained DiT" belong in the summary. Reuse the exact name of a concept the collection already has when it is the same thing.
- Send the pages you read as "pages" with your answers: each quote is checked against them and stored as found, close or not found.`

const conceptInput = z.object({ name: z.string().trim().min(1).max(120), type: z.enum(CONCEPT_TYPES).optional(), family: z.string().trim().max(120).optional() })
const SOURCE_LINKS = ['cites', 'extends', 'discusses', 'contradicts', 'related']
const zoteroPlanInput = {
  source: zoteroSource.describe('Stable source ID returned by the local Zotero migration tool.'),
  expected: z.number().int().min(0).max(100000).describe('Number of top-level records in the backed-up Zotero library.'),
}

// 项目只读来源与个人条目共用 library_item 和 cite。不能由此读取原库的批注、笔记或其他文件夹。
function sourceFor(library, user, projectId, id) {
  try { return library.get(user, id) }
  catch (error) {
    if (error.status !== 404 || !projectId) throw error
    return library.projectLibrary.read(user, projectId, id)
  }
}

export const libraryTools = [
  {
    name: 'library_zotero_plan', title: 'Check Zotero migration capacity', effect: 'read', private: true,
    description: 'Check the signed-in account’s total library capacity before sending any Zotero records.',
    input: z.strictObject(zoteroPlanInput),
    async run({ user, services }, { source, expected }) { return services.library.zotero.plan(user, source, expected) },
  },
  {
    name: 'library_zotero_begin', title: 'Open private Zotero migration collection', effect: 'add', changesLibrary: true, private: true,
    description: 'Create or reopen the destination for a backed-up Zotero library. Use the local library_migrate_zotero tool to run the complete migration.',
    input: z.strictObject({
      ...zoteroPlanInput,
      name: z.string().trim().min(1).max(120).describe('Name for the private destination collection.'),
      folders: z.string().min(2).max(2_000_000).describe('JSON folder tree from the Zotero backup.'),
    }),
    async run({ user, services }, input) { return services.library.zotero.begin(user, input) },
  },
  {
    name: 'library_zotero_write', title: 'Save a Zotero migration batch', effect: 'change', changesLibrary: true, private: true,
    description: 'Save checked records and their metadata in the private migration collection, upserting by Zotero source key. Attachment bytes stay in the local store.',
    input: z.strictObject({
      collection_id: z.uuid().describe('Private destination returned by library_zotero_begin.'),
      records: z.array(z.string().min(2).max(6_000_000)).min(1).max(50).describe('JSON records from the local Zotero migration tool.'),
    }),
    async run({ user, services }, { collection_id, records }) { return services.library.zotero.write(user, collection_id, records) },
  },
  {
    name: 'library_zotero_inventory', title: 'Read back Zotero migration inventory', effect: 'read', private: true,
    description: 'Read the saved hierarchy and the digests, titles and Miraleaf IDs of migrated Zotero records. Pass next as after to get the next page.',
    input: z.strictObject({
      collection_id: z.uuid(), after: zoteroKey.optional().describe('Cursor from the previous inventory page.'),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    async run({ user, services }, { collection_id, after, limit = 100 }) { return services.library.zotero.inventory(user, collection_id, after, limit) },
  },
  {
    name: 'library_zotero_record', title: 'Read a migrated Zotero record', effect: 'read', private: true,
    description: 'Read a migrated item’s original metadata, notes, annotation positions and attachment manifest.',
    input: z.strictObject({ item_id: z.uuid() }),
    async run({ user, services }, { item_id }) { return services.library.zotero.detail(user, item_id) },
  },
  {
    name: 'library_import_folder_tree', title: 'Preserve an imported reference library’s folder tree', effect: 'add', changesLibrary: true, private: true,
    description: 'Create a private destination for an external library snapshot. Supply the original folder IDs, parent IDs, names, and sibling order, including empty folders. Use library_import_records with source_key and folders on every record. Reuse the same source ID when retrying the same snapshot.',
    input: z.strictObject({
      source: z.string().trim().min(1).max(300).describe('Stable identifier for this source library snapshot.'),
      name: z.string().trim().min(1).max(120),
      expected: z.number().int().min(0).max(100000).describe('Total records planned for this snapshot, including unfiled records.'),
      folders: sourceFolderTree.describe('Original key, parent (null for a root), and name for every folder. Keep the source order within each parent.'),
    }),
    async run({ user, services }, input) { return services.library.folderImport.begin(user, input) },
  },
  {
    name: 'library_collection_folders', title: 'Read back imported folders', effect: 'read', private: true,
    description: 'Read the original folder hierarchy saved for a Zotero or other structured import. Read the folder keys of a record with library_item.',
    input: z.strictObject({ collection_id: z.uuid() }),
    async run({ user, services }, { collection_id }) { return services.library.folderImport.tree(user, collection_id) },
  },
  {
    name: 'library_import_references',
    title: 'Import a bibliography export',
    effect: 'change',
    changesLibrary: true,
    private: true,
    description: 'Import the decoded text of a Zotero, EndNote, Mendeley, PubMed or other bibliography export (RIS, BibTeX, EndNote tagged/XML, MEDLINE or Refer/BibIX). Merge matching records in the destination collection. Returns added, existing and skipped counts, skipped reasons and sample item IDs.',
    input: citationFileInput.extend({
      text: citationFileInput.shape.text.describe('Decoded bibliography contents.'),
      filename: citationFileInput.shape.filename.describe('Original export filename for format detection.'),
      collection_id: z.uuid().optional().describe('Writable collection ID. Omit for the personal library.'),
    }).strict(),
    async run({ user, services: { library } }, { collection_id, ...file }) {
      const collectionId = collection_id ?? library.personal(user.id)
      const { items, skipped, ...summary } = await library.importFilePaced(user, collectionId, file)
      const skippedByReason = {}
      for (const { reason } of skipped) skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1
      return { ...summary, collectionId, skippedCount: skipped.length, skippedByReason, skipped: skipped.slice(0, 50), items: items.slice(0, 50) }
    },
  },
  {
    name: 'library_import_records',
    title: 'Import structured reference records',
    effect: 'change',
    changesLibrary: true,
    private: true,
    description: 'Save up to 100 parsed bibliographic records. Matching items are merged in a regular import. In a folder-preserving import supply collection_id from library_import_folder_tree and the original source_key and complete folders list on every record. Distinct source keys stay separate even if their DOIs match.',
    input: z.strictObject({
      collection_id: z.uuid().optional().describe('Writable collection ID. Omit for the personal library.'),
      records: z.array(itemInput.pick({
        kind: true, title: true, authors: true, editors: true, date: true, venue: true,
        url: true, pdfUrl: true, ids: true, type: true, volume: true, issue: true, pages: true,
        publisher: true, place: true, edition: true, series: true, degree: true, language: true,
        abstract: true, tags: true, citeKey: true,
      }).extend({
        title: z.string().trim().min(1).max(500), kind: z.enum(SOURCE_KINDS).default('paper'),
        source_key: sourceFolderKey.optional().describe('Original record identifier for a folder-preserving import.'),
        folders: z.array(sourceFolderKey).max(10000).optional().describe('All original folder keys for this record. Use [] for an unfiled record.'),
        source_added: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional().describe('Original date or timestamp when the source library added this record.'),
      })).min(1).max(100).describe('Bibliographic records in input order.'),
    }),
    async run({ user, services: { library } }, { collection_id, records }) {
      const collectionId = collection_id ?? library.personal(user.id)
      const structured = records.some(record => record.source_key !== undefined || record.folders !== undefined || record.source_added !== undefined)
      const saved = structured ? library.folderImport.write(user, collectionId, records) : library.saveBatch(user, collectionId, records)
      const items = saved.map(({ created, item, previousKey }) => ({
        created, item: { id: item.id, key: item.key, citeKey: item.citeKey }, ...(previousKey ? { previousKey } : {}),
      }))
      return { collectionId, added: items.filter(entry => entry.created).length, items }
    },
  },
  {
    name: 'library_collections',
    title: 'List accessible collections',
    effect: 'read',
    description: 'The collections of the library you can read: your personal library and the shared ones, with how many items each holds, your role, and whether this project links it. Use library_search with project_only to browse linked folders and feeds. Linking never writes the bibliography.',
    input: z.object({}),
    async run({ projectId, user, services }) {
      const mounted = new Set(projectId ? services.library.mounted(user, projectId).map(collection => collection.id) : [])
      return services.library.collections(user).map(collection => drop({ id: collection.id, name: collection.name, personal: collection.personal || undefined, role: collection.role, items: collection.items, members: collection.members, citedByThisProject: mounted.has(collection.id) || undefined }))
    },
  },
  {
    name: 'library_search',
    title: 'Search library metadata',
    effect: 'read',
    description: 'Search the saved papers, posts and pages (title, authors, tags, notes, abstract, highlights, extracted answers) in one collection or all of them; every term must occur. Use project_only in a writing project for the shared library, folder and subscription sources. Without a query: the latest items. Each result has its id, citation key and the place that matched. This searches metadata on the server; the text inside PDFs is searched on the computer that has them (sdk/miraleaf.mjs: library_fulltext_search).',
    input: z.object({
      project_only: z.boolean().optional().describe('Search only sources linked to this project, including subscription articles. Requires project editor access.'),
      query: z.string().max(300).optional(), collection_id: z.uuid().optional(), kind: z.enum([...SOURCE_KINDS, 'concept']).optional(), tag: z.string().max(60).optional(),
      keys: z.array(z.string().max(2100)).max(2000).optional().describe('Only the items with these identity keys (as the local PDF store names them).'),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    async run({ projectId, user, services }, { project_only, query = '', collection_id, kind, tag, keys, limit = 20 }) {
      const { library, sql } = services
      const context = project_only && library.projectLibrary.context(user, projectId)
      const all = context ? [...new Map([...context.collections, ...context.feeds].map(c => [c.id, c])).values()] : library.collections(user)
      const chosen = collection_id ? all.filter(collection => collection.id === collection_id) : all
      if (collection_id && !chosen.length) throw new HttpError(404, '文献集不存在 / collection not found')
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
      const wanted = keys && new Set(keys)
      const hits = []
      for (const collection of chosen) {
        const notes = new Map()
        if (!context && terms.length) {
          for (const row of sql.all('SELECT a.item_id AS itemId, a.data FROM library_annotations a JOIN library_items i ON i.id=a.item_id WHERE i.collection_id=?', collection.id)) {
            const data = JSON.parse(row.data)
            notes.set(row.itemId, `${notes.get(row.itemId) ?? ''} ${data.text ?? ''} ${data.note ?? ''}`)
          }
        }
        const entries = context ? library.projectLibrary.sources(user, projectId, collection.id, true) : library.items(user, collection.id)
        for (const entry of entries) {
          if (kind ? entry.kind !== kind : entry.kind === 'concept') continue
          if (tag && !(entry.tags ?? []).some(value => value.toLowerCase() === tag.toLowerCase())) continue
          if (wanted && !wanted.has(entry.key)) continue
          const found = terms.length ? matchItem(entry, terms, notes.get(entry.id)) : { score: 0 }
          if (found) hits.push({ entry, collection, ...found })
        }
      }
      hits.sort((a, b) => b.score - a.score || (a.entry.updated < b.entry.updated ? 1 : -1))
      return {
        total: hits.length,
        items: hits.slice(0, limit).map(hit => drop({ ...brief(hit.entry), collection: context ? hit.collection.folder?.name ?? hit.collection.name : hit.collection.personal ? 'My library' : hit.collection.name,
          projectSource: context ? true : undefined, matched: hit.matched, snippet: hit.snippet })),
      }
    },
  },
  {
    name: 'library_item',
    title: 'Read saved library source',
    effect: 'read',
    description: 'Project-only sources return shared metadata and abstract. One library item in full: metadata, abstract, notes, the answers extracted for its collection\'s aspects, highlights and notes made while reading (with pages), its links to other items and concepts, how many references are stored, and its BibTeX entry.',
    input: z.object({ item_id: z.uuid() }),
    async run({ projectId, user, services }, { item_id }) {
      const { library } = services
      const entry = sourceFor(library, user, projectId, item_id)
      if (entry.projectSource) return drop({ ...entry, bibtex: toBibtex([entry]).trim() })
      const titles = new Map(library.items(user, entry.collectionId).map(other => [other.id, other]))
      const links = library.links(user, entry.collectionId).filter(edge => edge.from === item_id || edge.to === item_id).map(edge => {
        const other = titles.get(edge.from === item_id ? edge.to : edge.from)
        return drop({ kind: edge.kind, direction: edge.from === item_id ? 'out' : 'in', id: other?.id, title: other?.title, itemKind: other?.kind, aspect: edge.aspect })
      })
      return drop({
        ...brief(entry), collection: entry.collectionName ?? 'My library', role: entry.role, date: entry.date, pdfUrl: entry.pdfUrl,
        abstract: entry.abstract, excerpt: entry.excerpt, quote: entry.quote, note: entry.note,
        folderKeys: entry.folderImport?.folders ?? entry.zotero?.folders, sourceKey: entry.folderImport?.sourceKey,
        researchType: entry.researchType,
        answers: entry.facets && Object.fromEntries(Object.entries(entry.facets).map(([key, facet]) => [key, drop({ summary: facet.summary, stated: facet.stated, concepts: facet.concepts, evidence: facet.evidence })])),
        annotations: library.annotations(user, item_id).slice(0, 200).map(note => drop({ page: note.page, kind: note.kind, text: clip(note.text, 600), note: note.note, by: note.authorName })),
        links, references: entry.referenceCount ?? 0,
        bibtex: entry.kind === 'concept' ? undefined : toBibtex([entry]).trim(),
      })
    },
  },
  {
    name: 'library_add',
    title: 'Save source to collection',
    effect: 'change',
    changesLibrary: true,
    description: 'Save a source in a collection (the personal library unless one is named). Give an arXiv id, a DOI, a PubMed id (pmid) or the ISBN of a book and the metadata comes from arXiv / Crossref / PubMed / Open Library; or a link (a PubMed or PMC link is looked up too), or the fields themselves. For a PDF on the caller\'s computer give file_name and first_page (the text of its first page): the arXiv stamp or DOI there identifies the paper, and is kept only when it is the paper\'s own. The same source saved again updates the one entry. Returns the item with its citation key.',
    input: z.object({
      collection_id: z.uuid().optional(), arxiv: z.string().max(80).optional(), doi: z.string().max(300).optional(), pmid: z.string().max(80).optional(), isbn: z.string().max(40).optional(), url: z.string().max(2000).optional(),
      title: z.string().max(500).optional(), authors: z.array(z.string().max(200)).max(200).optional(), date: z.string().max(40).optional(), venue: z.string().max(300).optional(),
      abstract: z.string().max(6000).optional(), kind: z.enum(SOURCE_KINDS).optional(), tags: z.array(z.string().max(60)).max(40).optional(), note: z.string().max(20000).optional(),
      file_name: z.string().max(300).optional(), first_page: z.string().max(20000).optional(),
    }),
    async run({ user, services }, input) {
      const { library } = services
      let ids = { arxiv: input.arxiv ? normalizeArxiv(input.arxiv) : null, doi: input.doi ? normalizeDoi(input.doi) : null, pmid: input.pmid ? normalizePmid(input.pmid) : null, isbn: input.isbn ? normalizeIsbn(input.isbn) : null }
      if ((input.arxiv && !ids.arxiv) || (input.doi && !ids.doi)) throw new HttpError(400, 'not an arXiv id or a DOI')
      if ((input.pmid && !ids.pmid) || (input.isbn && !ids.isbn)) throw new HttpError(400, input.pmid && !ids.pmid ? 'not a PubMed id' : 'not a valid ISBN (the check digit does not match)')
      const stated = Object.values(ids).some(Boolean)
      let fromLink = {}
      if (!stated && input.url) {
        const { resolve, ...rest } = fromText(input.url) ?? {}
        fromLink = rest
        if (resolve) ids = { arxiv: rest.ids?.arxiv ?? null, doi: rest.ids?.doi ?? null, pmid: rest.ids?.pmid ?? null, pmcid: rest.ids?.pmcid ?? null }
      }
      const linked = Object.values(ids).some(Boolean)
      // A PDF: "2104.08821.pdf" names itself; otherwise its first page may carry the arXiv stamp or a DOI.
      const fileTitle = input.file_name ? input.file_name.split(/[\\/]/).pop().replace(/\.pdf$/i, '').replace(/[_\s]+/g, ' ').trim() : ''
      let guess = null
      if (!linked && fileTitle && normalizeArxiv(fileTitle)) { ids = { arxiv: normalizeArxiv(fileTitle), doi: null }; guess = 'file name' }
      else if (!linked && input.first_page) {
        const found = paperIdsInText(input.first_page)
        if (found.arxiv) { ids = { arxiv: found.arxiv, doi: null }; guess = 'arXiv stamp' } else if (found.doi) { ids = { arxiv: null, doi: found.doi }; guess = 'DOI on the first page' }
      }
      let resolved = null
      if (Object.values(ids).some(Boolean)) {
        // One identifier is looked up: arXiv before DOI before PubMed before ISBN.
        try { resolved = await library.resolve(ids.arxiv ? { arxiv: ids.arxiv } : ids.doi ? { doi: ids.doi } : drop({ pmid: ids.pmid, pmcid: ids.pmcid, isbn: ids.isbn })) } catch (error) { if (!guess) throw error }
      }
      // A DOI printed on a first page can be a cited paper's: keep it only when that title is on the page, or is the file's name.
      if (resolved && guess === 'DOI on the first page' && !squash(input.first_page).includes(titleKey(resolved.title)) && titleOverlap(resolved.title, input.title ?? fileTitle.split(' - ').pop()) < 0.6) resolved = null
      const given = drop({ title: input.title, authors: input.authors, date: input.date, venue: input.venue, abstract: input.abstract, kind: input.kind, url: fromLink.url ? undefined : input.url })
      // "Chen et al. - 2023 - Title.pdf", as Zotero and many people name files (see parseZoteroName in desktop/zotero.mjs).
      const named = fileTitle.match(/^(.+?) - ((?:1[89]|20)\d\d) - (.+)$/)
      const fromFile = !fileTitle ? {} : named
        ? { kind: 'paper', title: named[3].trim(), date: named[2], authors: named[1].replace(/\s+(et al\.?|等)$/i, '').split(/\s+and\s+|\s*&\s*|\s+和\s+|、/).map(name => name.trim()).filter(Boolean) }
        : { kind: 'paper', title: fileTitle }
      const item = { ...fromFile, ...fromLink, ...(resolved ?? {}), ...given, ...(input.tags ? { tags: input.tags } : {}), ...(input.note ? { note: input.note } : {}) }
      if (!item.kind) item.kind = resolved ? 'paper' : item.url ? 'web' : 'note'
      const saved = library.save(user, input.collection_id ?? library.personal(user.id), item)
      return drop({ created: saved.created, item: brief(saved.item), previousKey: saved.previousKey, identifiedBy: resolved ? guess ?? (ids.arxiv ? 'arXiv' : ids.doi ? 'DOI' : ids.pmid || ids.pmcid ? 'PubMed' : 'ISBN') : undefined, note: !resolved && (fileTitle || input.first_page) ? 'No arXiv id or DOI identified this PDF: the item has the file\'s name. Read its first page and complete it with library_update.' : undefined })
    },
  },
  {
    name: 'library_update',
    title: 'Update library item',
    effect: 'change',
    changesLibrary: true,
    description: 'Change an item: its fields, its tags (replace them, or add and remove some), its note (replace it, or append to it), its citation key. To classify, tag the item; to put it in another collection, library_copy. previousKey in the answer means the item\'s identity changed (a new title, a DOI learned): the local PDF folder files its PDF under the identity, and sdk/miraleaf.mjs moves it along.',
    input: z.object({
      item_id: z.uuid(), title: z.string().max(500).optional(), authors: z.array(z.string().max(200)).max(200).optional(), date: z.string().max(40).optional(), venue: z.string().max(300).optional(),
      abstract: z.string().max(6000).optional(), url: z.string().max(2000).optional(), arxiv: z.string().max(80).optional(), doi: z.string().max(300).optional(), cite_key: z.string().max(80).optional(), kind: z.enum(SOURCE_KINDS).optional(),
      tags: z.array(z.string().max(60)).max(40).optional(), add_tags: z.array(z.string().max(60)).max(40).optional(), remove_tags: z.array(z.string().max(60)).max(40).optional(),
      note: z.string().max(20000).optional(), append_note: z.string().max(8000).optional(),
    }),
    async run({ user, services }, { item_id, cite_key, tags, add_tags, remove_tags, note, append_note, arxiv, doi, ...fields }) {
      const { library } = services
      const current = library.get(user, item_id)
      const patch = drop(fields)
      if (cite_key) patch.citeKey = cite_key
      if (arxiv || doi) patch.ids = drop({ ...current.ids, arxiv: arxiv ? normalizeArxiv(arxiv) ?? undefined : current.ids?.arxiv, doi: doi ? normalizeDoi(doi) ?? undefined : current.ids?.doi })
      if (tags || add_tags || remove_tags) {
        const gone = new Set((remove_tags ?? []).map(tag => tag.toLowerCase()))
        patch.tags = [...new Set([...(tags ?? current.tags ?? []), ...(add_tags ?? [])].map(tag => tag.trim()).filter(Boolean))].filter(tag => !gone.has(tag.toLowerCase()))
      }
      if (note !== undefined) patch.note = note
      else if (append_note) patch.note = current.note ? `${current.note}\n\n${append_note}` : append_note
      if (!Object.keys(patch).length) throw new HttpError(400, 'nothing to change')
      const updated = library.update(user, item_id, patch)
      // An item without a DOI, arXiv id or link is identified by its title: a PDF kept on someone's computer is filed under that identity.
      return drop({ item: brief(updated), previousKey: updated.key === current.key ? undefined : current.key })
    },
  },
  {
    name: 'library_create_collection',
    title: 'Create library collection',
    effect: 'add',
    changesLibrary: true,
    description: 'Make a new collection (a reading list, a topic, the sources of one paper). Items are put in it with library_add or library_copy.',
    input: z.object({ name: z.string().trim().min(1).max(120) }),
    async run({ user, services }, { name }) { return { ...services.library.createCollection(user, name), name } },
  },
  {
    name: 'library_copy',
    title: 'Copy source to collection',
    effect: 'add',
    changesLibrary: true,
    description: 'Put an item in another collection as well (its metadata; a personal note is not copied). The copy has its own citation key there.',
    input: z.object({ item_id: z.uuid(), collection_id: z.uuid() }),
    async run({ user, services }, { item_id, collection_id }) {
      const saved = services.library.copy(user, item_id, collection_id)
      return { created: saved.created, item: brief(saved.item) }
    },
  },
  {
    name: 'library_remove',
    title: 'Delete library item',
    effect: 'change',
    changesLibrary: true,
    scope: 'full',
    description: 'Delete an item from its collection, with its highlights, notes and links. Only when the user asked for it; it cannot be undone.',
    input: z.object({ item_id: z.uuid() }),
    async run({ user, services }, { item_id }) {
      const entry = services.library.get(user, item_id)
      services.library.remove(user, item_id)
      return { removed: { id: entry.id, title: entry.title } }
    },
  },
  {
    name: 'library_link',
    title: 'Change library relationships',
    effect: 'change',
    changesLibrary: true,
    description: `Relate two items of one collection, or an item and a concept (made if the collection does not have it). Between sources: ${SOURCE_LINKS.join(', ')}. From a source to a concept: ${CONCEPT_RELATIONS.join(', ')} (concept types: ${CONCEPT_TYPES.join(', ')}). remove: true takes the link away.`,
    input: z.object({ from: z.uuid(), to: z.uuid().optional(), concept: conceptInput.optional(), kind: z.enum(LINK_KINDS), remove: z.boolean().optional() }),
    async run({ user, services }, { from, to, concept, kind, remove }) {
      const { library } = services
      if (Boolean(to) === Boolean(concept)) throw new HttpError(400, 'give `to` (an item id) or `concept` (a name), one of them')
      const source = library.get(user, from)
      let target = to
      if (concept) target = library.save(user, source.collectionId, drop({ kind: 'concept', title: concept.name, conceptType: concept.type ?? 'topic', family: concept.family })).item.id
      if (remove) library.unlink(user, source.collectionId, { kind, from, to: target })
      else library.link(user, source.collectionId, { kind, from, to: target })
      return drop({ kind, from, to: target, concept: concept?.name, removed: remove || undefined })
    },
  },
  {
    name: 'library_set_references',
    title: 'Replace saved reference list',
    effect: 'change',
    changesLibrary: true,
    description: 'Store a paper\'s reference list, which is what joins it to the other papers of its collection (who cites whom, which works they both cite). Give `pages`: the text of the PDF\'s pages from its "References" heading on, as read on the caller\'s computer — the entries are parsed here (title, arXiv id, DOI, year) and only those are kept. Or give `references` already parsed.',
    input: z.object({
      item_id: z.uuid(), pages: z.array(z.string().max(120_000)).max(400).optional(),
      references: z.array(z.object({ title: z.string().max(300).default(''), arxiv: z.string().max(40).optional(), doi: z.string().max(200).optional(), year: z.string().max(8).optional() })).max(800).optional(),
    }),
    async run({ user, services }, { item_id, pages, references }) {
      if (!pages && !references) throw new HttpError(400, 'give pages or references')
      const list = references ?? parseReferences(pages)
      const { count } = services.library.setReferences(user, item_id, list)
      return drop({ count, examples: list.slice(0, 3).map(reference => reference.title).filter(Boolean), note: count ? undefined : 'No reference list was found in these pages: send the pages from the "References" heading to the end.' })
    },
  },
  {
    name: 'library_network',
    title: 'Read citation network',
    effect: 'read',
    description: 'How the papers of a collection hang together: which cite which (from their stored reference lists), which cite the same works, which share a concept, the links people made, and the works most cited across the collection that are not in it yet (candidates to add). Papers without a stored reference list are named: read their PDFs (library_set_references) to join them in.',
    input: z.object({ collection_id: z.uuid().optional(), limit: z.number().int().min(1).max(200).optional() }),
    async run({ user, services }, { collection_id, limit = 40 }) {
      const { library } = services
      const collectionId = collection_id ?? library.personal(user.id)
      const collection = library.access(collectionId, user)
      const relations = library.relations(user, collectionId)
      const items = new Map(library.items(user, collectionId).map(entry => [entry.id, entry]))
      const name = id => items.get(id)?.title ?? id
      return {
        collection: { id: collectionId, name: collection.personal ? 'My library' : collection.name },
        papers: relations.papers.map(paper => drop({ id: paper.id, title: paper.title, citeKey: items.get(paper.id)?.citeKey, references: paper.references, citedInCollection: paper.citedInCollection || undefined })),
        citations: relations.citations.map(citation => ({ from: name(citation.from), to: name(citation.to), fromId: citation.from, toId: citation.to })),
        related: relations.pairs.slice(0, limit).map(pair => drop({
          a: name(pair.a), b: name(pair.b), aId: pair.a, bId: pair.b, score: pair.score,
          cites: pair.cites.map(citation => `${name(citation.from)} → ${name(citation.to)}`),
          sharedReferences: pair.shared.length || undefined, sharedReferenceExamples: pair.shared.slice(0, 3).map(work => work.title),
          sharedConcepts: pair.concepts.map(concept => concept.same ? concept.a.names[0] : `${concept.family}: ${concept.a.names.join(', ')} / ${concept.b.names.join(', ')}`),
          links: pair.links.map(link => `${name(link.from)} ${link.kind} ${name(link.to)}`),
        })),
        mostCitedOutside: relations.topWorks.slice(0, 20).map(work => drop({ title: work.title, arxiv: work.arxiv, doi: work.doi, year: work.year, citedBy: work.citedBy.length })),
        withoutReferences: relations.papers.filter(paper => paper.kind === 'paper' && !paper.references).map(paper => ({ id: paper.id, title: paper.title })),
      }
    },
  },
  {
    name: 'library_annotate',
    title: 'Add library annotation',
    effect: 'add',
    changesLibrary: true,
    description: 'Keep a note on an item, as the reader does: a passage (`text`, with its page) and what you say about it (`note`) — an explanation, an answer to the user\'s question about the paper, a summary. It shows in the reader next to the PDF for everyone the collection is shared with.',
    input: z.object({ item_id: z.uuid(), page: z.number().int().min(1).max(100000).optional(), text: z.string().max(8000).optional(), note: z.string().min(1).max(20000) }),
    async run({ user, services }, { item_id, page, text, note }) {
      const saved = services.library.annotate(user, item_id, drop({ page, text, note, kind: 'ai' }))
      return { annotationId: saved.id, page: saved.page ?? null }
    },
  },
  {
    name: 'library_aspects',
    title: 'Read extraction questions',
    effect: 'read',
    description: 'Get questions, attribution rules, existing concepts and related sources. For a paper, confirm the suggested research type with the user and pass research_type here and to library_apply_extraction. Without a type, uses the saved choice or the collection defaults.',
    input: z.object({ collection_id: z.uuid().optional(), item_id: z.uuid().optional(), research_type: z.enum(RESEARCH_TYPES).optional() }),
    async run({ user, services }, { collection_id, item_id, research_type }) {
      const { library } = services
      const item = item_id ? library.get(user, item_id) : null
      const researchType = !item || item.kind === 'paper' ? research_type ?? item?.researchType : undefined
      const collectionId = item?.collectionId ?? collection_id ?? library.personal(user.id)
      const collection = library.collections(user).find(entry => entry.id === collectionId)
      if (!collection) throw new HttpError(404, '文献集不存在 / collection not found')
      const entries = library.items(user, collectionId)
      return {
        collection: { id: collectionId, name: collection.name },
        researchType,
        suggestedResearchType: item && !researchType ? suggestResearchType(item) || undefined : undefined,
        aspects: extractionAspects(researchType, collection).map(aspect => ({ key: aspect.key, label: aspect.label, question: aspect.question, relation: aspect.relation, conceptType: aspect.type })),
        rules: rulesFor(researchType),
        concepts: entries.filter(entry => entry.kind === 'concept').slice(0, 400).map(entry => drop({ name: entry.title, type: entry.conceptType ?? 'topic', family: entry.family })),
        items: entries.filter(entry => entry.kind !== 'concept' && entry.id !== item_id).slice(0, 300).map(entry => ({ id: entry.id, title: entry.title })),
      }
    },
  },
  {
    name: 'library_apply_extraction',
    title: 'Save source extraction',
    effect: 'change',
    changesLibrary: true,
    description: 'File what you read in a source: an answer per question from library_aspects, each with its concepts and verbatim quotes, plus other concepts and links to other items. Use the same confirmed research_type. Selected concepts are created or reused and linked to the item. Give `pages` (the text you read, page by page) and every quote is checked against it.',
    input: z.object({
      item_id: z.uuid(), research_type: z.enum(RESEARCH_TYPES).optional(),
      answers: z.array(z.object({
        key: z.string().max(40), stated: z.boolean().default(true), summary: z.string().max(2000).default(''),
        evidence: z.array(z.object({ page: z.number().int().nullable().optional(), quote: z.string().min(1).max(600) })).max(4).default([]),
        concepts: z.array(conceptInput).max(6).default([]),
      })).max(12).default([]),
      concepts: z.array(conceptInput.extend({ relation: z.enum(CONCEPT_RELATIONS).default('about') })).max(30).default([]),
      links: z.array(z.object({ kind: z.enum(SOURCE_LINKS), to: z.uuid() })).max(50).default([]),
      pages: z.array(z.string().max(120_000)).max(600).optional().describe(`The text you read, ${PAGES_LIMIT} characters in all at most.`),
    }),
    async run({ user, services }, { item_id, research_type, answers, concepts, links, pages }) {
      // Every quote is looked for in all of the text: more of it than a long work's is refused before anything is read.
      const size = (pages ?? []).reduce((sum, page) => sum + page.length, 0)
      if (size > PAGES_LIMIT) throw new HttpError(400, `pages: ${size} characters, more than ${PAGES_LIMIT}: send the pages the quotes are on, or the work in parts`)
      const { library } = services
      const entry = library.get(user, item_id)
      const researchType = entry.kind === 'paper' ? research_type ?? entry.researchType : undefined
      const known = new Set(extractionAspects(researchType, entry).map(aspect => aspect.key))
      const text = pages?.join('\n\n') ?? null
      const quotes = { checked: 0, exact: 0, close: 0, notFound: [] }
      const named = concept => !GENERIC_CONCEPT.test(concept.name)
      const dropped = [...answers.flatMap(answer => answer.concepts), ...concepts].filter(concept => !named(concept)).map(concept => concept.name)
      const facets = answers.filter(answer => known.has(answer.key)).map(answer => ({
        key: answer.key, stated: answer.stated && Boolean(answer.summary.trim()), summary: answer.summary,
        concepts: answer.stated ? answer.concepts.filter(named) : [],
        evidence: answer.evidence.map(quote => {
          const match = text === null ? null : quoteMatch(text, quote.quote)
          if (text !== null) {
            quotes.checked += 1
            if (match) quotes[match] += 1
            else quotes.notFound.push(clip(quote.quote, 160))
          }
          return { page: quote.page ?? null, quote: quote.quote, verified: match !== null, match }
        }),
      }))
      const result = library.applyExtraction(user, item_id, { researchType, facets, concepts: concepts.filter(named), links })
      return drop({
        answers: facets.length, conceptsCreated: result.created, linked: result.linked,
        ignoredAspects: answers.filter(answer => !known.has(answer.key)).map(answer => answer.key),
        droppedConcepts: dropped.length ? dropped : undefined,
        quotes: text === null ? 'not checked: no pages were given' : quotes.notFound.length ? quotes : { checked: quotes.checked, exact: quotes.exact, close: quotes.close },
        note: quotes.notFound.length ? 'Some quotes are not in the pages given: they are stored as unverified. Copy them exactly and file the answer again.' : undefined,
      })
    },
  },
  {
    name: 'library_published',
    title: 'Find or apply published version',
    effect: 'change',
    mcpDescription: 'Look up the peer-reviewed publication that matches a library item. With apply enabled, replace the item’s publication metadata with the verified record.',
    // Looking is reading; `apply` changes the item.
    changesLibrary: args => Boolean(args.apply),
    description: 'Where a paper the library holds as a preprint was published: asks OpenAlex (by arXiv id), OpenReview and Crossref (by title) and the NeurIPS, ICLR and PMLR proceedings, and reads the entry from the venue\'s own record. Answers the venue, year, pages and DOI found and what would change in the item; `apply` makes the item that version (its citation key, its title\'s wording and its arXiv id stay). Also completes an entry that names a venue but lacks pages. Nothing is guessed: "found: false" means no source had it, and `failures` names the services that could not be reached.',
    input: z.object({ item_id: z.uuid(), apply: z.boolean().optional(), again: z.boolean().optional().describe('Ask the services again instead of answering from what was found before.') }),
    async run({ user, services }, { item_id, apply = false, again = false }) {
      const result = await services.library.findPublished(user, item_id, { apply, force: again })
      const item = result.item
      return drop({
        found: result.found, source: result.source, url: result.url, applied: result.applied || undefined, alreadyInCollection: result.duplicate || undefined,
        venue: result.found ? item.venue : undefined, year: result.found ? (item.date ?? '').slice(0, 4) : undefined, pages: result.found ? item.pages : undefined, doi: result.found ? item.ids?.doi : undefined,
        changes: result.changes, lacks: result.found ? entryIssues(item).missing.concat(entryIssues(item).weak) : undefined,
        previousKey: item.previousKey, item: result.applied ? brief(item) : undefined, failures: result.failures?.length ? result.failures : undefined,
        note: result.found ? (result.duplicate ? 'The collection already holds the published paper as another item: this one was left as it is.' : apply ? undefined : 'Nothing was changed: call again with apply to make the item this version.') : result.failures?.length ? 'Publication lookup incomplete. Keep the preprint explicit until verified.' : 'No matched publication was found. Keep the preprint explicit.',
      })
    },
  },
  {
    name: 'cite',
    title: 'Propose citation from library',
    effect: 'change',
    mcpDescription: 'Find or prepare a BibTeX entry and optionally propose a citation at an anchored location in the manuscript. Can record evidence. The bibliography changes only after human review.',
    project: true,
    role: 'editor',
    description: 'Cite library items in the paper, in one step. For each item the key to use is found: an entry the project\'s bibliography already has for that paper, or else a new BibTeX entry proposed in the project\'s .bib file, written the way the project\'s submission target expects (its venue names, its fields, its form for a preprint). Preprints are checked for a matching journal or conference version automatically. Inspect publicationChecks for unresolved sources. The library is unchanged. With `path` and `after` (the words the citation follows, copied from the file) the \\cite itself is proposed there, joined to a citation already at that place; `pages` puts a page or a range in it (\\cite[p.~42]{key}), as a book or a long report needs. Proposals answer as a git diff and wait for a person to accept, like every edit.',
    input: z.object({
      item_ids: z.array(z.uuid()).min(1).max(20), path: z.string().optional(), after: z.string().min(1).max(2000).optional(),
      command: z.enum(['cite', 'citep', 'citet', 'parencite', 'textcite', 'autocite']).optional(),
      pages: z.string().trim().max(60).optional().describe('The page or pages cited, for one item: "42", "33-35", "ch. 3".'),
      support: z.object({
        quote: z.string().min(1).max(600).describe('The passage of the cited work that backs the sentence, copied verbatim.'),
        page: z.number().int().min(1).max(100000).optional(), text: z.array(z.string().max(120_000)).max(60).optional().describe('The pages you read it on: the quote is checked against them.'),
      }).optional().describe('With path and after, for one item: the passage it rests on, kept as the citation\'s check (citation_contexts shows it).'),
    }),
    async run({ projectId, user, services }, { item_ids, path, after, command = 'cite', pages = '', support }) {
      const { library, projects, docs, proposals, sql } = services
      if (Boolean(path) !== Boolean(after)) throw new HttpError(400, 'give `path` and `after` together: the file, and the words the citation follows')
      if (pages && new Set(item_ids).size > 1) throw new HttpError(400, 'pages: a page belongs to one source; cite it alone')
      const bib = projectBib(sql, projects, projectId)
      const saved = [...new Set(item_ids)].map(itemId => sourceFor(library, user, projectId, itemId))
      if (saved.some(item => item.kind === 'concept')) throw new HttpError(400, 'a concept is not a source: cite the paper that proposes it')
      const versions = await Promise.all(saved.map(item => citationVersion(library, item)))
      const items = versions.map(version => version.item)
      const publicationChecks = versions.flatMap(({ item, check }) => check ? [{ itemId: item.id, ...check }] : [])
      const textFiles = () => projects.listFiles(projectId).filter(file => file.type === 'text')
      const scan = () => textFiles().filter(file => file.path.endsWith('.bib')).flatMap(file => bibEntries(docs.text(file.id), file.path))
      const known = scan()
      const pending = proposals.list(projectId, { status: 'open' }).filter(proposal => proposal.path.endsWith('.bib')).flatMap(proposal => bibEntries(proposal.proposed, proposal.path))
      const offers = createFileProposals(services)
      const pendingFiles = offers.list(projectId).filter(row => row.path.endsWith('.bib') && row.type === 'text')
      for (const row of pendingFiles) pending.push(...bibEntries(offers.bytesOf(projectId, row.id).data.toString('utf8'), row.path))
      let newBib = null
      const citations = []
      const adding = []
      const upgrades = new Map()
      const notices = []
      for (const item of items) {
        const found = known.find(entry => !entry.preprint && samePaper(entry, item)) ?? known.find(entry => samePaper(entry, item))
        if (found) {
          let status = 'in the bibliography'
          if (found.preprint && item.venue && !isPreprint(item)) {
            const conflict = found.arxiv && item.ids?.arxiv && found.arxiv !== item.ids.arxiv
            if (conflict || found.file === 'library.bib' || pending.some(entry => entry.file === found.file && entry.key === found.key && !entry.preprint)) {
              notices.push('Check ' + found.key + ' in ' + found.file + ' before accepting. Confirm the published version before replacing the entry.')
            } else {
              if (!upgrades.has(found.file)) upgrades.set(found.file, new Map())
              upgrades.get(found.file).set(found.key, { ...item, citeKey: found.key })
              status = 'published version proposed'
            }
          }
          citations.push({ itemId: item.id, title: item.title, key: found.key, bibliography: found.file, status })
          continue
        }
        const waiting = [...pending, ...adding].find(entry => samePaper(entry, item))
        if (waiting) { citations.push({ itemId: item.id, title: item.title, key: waiting.key, bibliography: waiting.file, status: 'proposed, waiting to be accepted' }); continue }
        const taken = new Set([...known, ...pending, ...adding].map(entry => entry.key))
        const base = item.citeKey || citeKey(item, new Set())
        let key = base
        for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`
        adding.push({ key, item, doi: item.ids?.doi ? normalizeDoi(item.ids.doi) : null, arxiv: item.ids?.arxiv ?? null, title: bibTitleKey(item.title) })
        citations.push({ itemId: item.id, title: item.title, key, status: 'proposed' })
      }

      let bibliography = null
      let createdFile = null
      if (adding.length) {
        let target = bibliographyFile(textFiles(), docs)
        if (!target) {
          createdFile = 'references.bib'
          if (pendingFiles.some(row => row.path === createdFile)) throw new HttpError(409, 'Review the pending references.bib before adding more entries.')
          target = { path: createdFile }
        }
        for (const entry of adding) { entry.file = target.path; citations.find(citation => citation.itemId === entry.item.id).bibliography = target.path }
        const entries = formatBib(adding.map(({ key, item }) => ({ ...item, citeKey: key })), { target: bib.target, venue: bib.venue })
        const append = text => appendBib(text, entries)
        const rationale = `Bibliography from the library: ${adding.map(entry => entry.key).join(', ')}.`
        if (!target.id) {
          newBib = offers.offer(projectId, user, { path: target.path, data: Buffer.from(append('')), rationale, textOnly: true })
        } else {
          const live = docs.text(target.id)
          const by = acting()?.agent
          // 连续添加文献时，保留上一份提案的审阅记录，只合并同一 Agent 的追加。
          const mine = proposals.list(projectId, { status: 'open' }).find(p =>
            p.fileId === target.id && p.source === 'agent' && p.userId === user.id && !p.commentId &&
            by && p.agent?.kind === by.kind && (p.agent.client ?? p.agent.name) === (by.client ?? by.name) &&
            p.base === live && p.proposed.startsWith(live))
          bibliography = proposals.create(projectId, user, { fileId: target.id, proposed: append(mine?.proposed ?? live), rationale, source: 'agent', extendsId: mine?.id })
        }
      }

      const replacements = []
      for (const [file, entries] of upgrades) {
        const target = projects.readText(projectId, file)
        let proposed = target.text
        for (const [key, item] of entries) {
          const entry = formatBib([item], { target: bib.target, venue: bib.venue })
          proposed = replaceBibEntry(proposed, key, entry)
        }
        if (proposed && proposed !== target.text) replacements.push(proposals.create(projectId, user, {
          fileId: target.id, proposed, rationale: 'Cite the published version under the existing key. Check any page-specific claims.', source: 'agent',
        }))
      }

      const keys = [...new Set(citations.map(citation => citation.key))]
      let edit = null
      let already = false
      let supportRecord = null
      if (path) {
        const file = projects.readText(projectId, path)
        const first = file.text.indexOf(after)
        if (first < 0) throw new HttpError(400, `after: these words are not in ${path}; read the file and copy them exactly`)
        if (file.text.indexOf(after, first + 1) >= 0) throw new HttpError(400, `after: these words occur more than once in ${path}; include more of the sentence`)
        // A citation stands before the mark that closes its clause: `after` that ends in one is taken up to the mark.
        const at = first + after.trimEnd().replace(/[.,;:!?。，；：！？]$/, '').length
        const rest = file.text.slice(at)
        // A citation with a page stands on its own: its page is not the neighbouring keys'.
        const existing = pages ? null : rest.match(/^(\s*(?:~\s*)?\\(?:cite[a-zA-Z]*|parencite|textcite|autocite)\*?(?:\[[^\]]*\])*\{)([^}]*)\}/)
        let next = null
        if (existing) {
          const have = existing[2].split(',').map(key => key.trim()).filter(Boolean)
          const more = keys.filter(key => !have.includes(key))
          if (more.length) next = `${file.text.slice(0, at)}${existing[1]}${[...have, ...more].join(',')}}${rest.slice(existing[0].length)}`
          else already = true
        } else next = `${file.text.slice(0, at)}${/[\s~]$/.test(file.text.slice(0, at)) ? '' : '~'}${citeCommand(keys, { command, pages, target: bib.target })}${rest}`
        if (next !== null) edit = proposals.create(projectId, user, { fileId: file.id, proposed: next, rationale: `Cite ${keys.join(', ')}.`, source: 'agent' })
        // The passage the citation rests on, kept for the sentence it goes in.
        if (support && keys.length === 1) supportRecord = recordAt(services, projectId, user, { path, at, key: keys[0], quote: support.quote, page: support.page ?? null, pages: support.text ?? null })
      }
      const described = [bibliography, ...replacements, edit].filter(Boolean).map(proposal => describeProposal(proposal, user))
      if (newBib) described.unshift({ proposalId: newBib.id, kind: 'file', path: newBib.path, diff: newBib.diff, added: newBib.added, removed: newBib.removed })
      const diff = described.map(proposal => proposal.diff).join('')
      const preprints = adding.filter(entry => isPreprint(entry.item))
      return drop({
        command: citeCommand(keys, { command, pages, target: bib.target }), target: bib.target, citations,
        publicationChecks: publicationChecks.length ? publicationChecks : undefined,
        proposals: described.map(proposal => ({ proposalId: proposal.proposalId, kind: proposal.kind, path: proposal.path, hunks: proposal.hunks, added: proposal.added, removed: proposal.removed })),
        support: supportRecord ?? undefined,
        note: [
          ...notices,
          publicationChecks.some(check => check.status === 'unavailable') ? 'Publication lookup incomplete. Verify the flagged preprints before submission.' : '',
          publicationChecks.some(check => check.status === 'ambiguous') ? 'Publication records disagree. Check the flagged sources manually.' : '',
          createdFile ? `The project had no bibliography file: ${createdFile} is proposed as a new file; the paper needs \\bibliography{references}.` : '',
          adding.length ? 'The new keys resolve once the bibliography proposal is accepted in Miraleaf.' : '',
          already ? 'These keys are already cited at that place.' : '',
          preprints.length ? `Cited as ${preprints.length > 1 ? 'preprints' : 'a preprint'}: ${preprints.map(entry => entry.key).join(', ')}. If published since, library_published finds the version to cite.` : '',
          path ? '' : `Put ${citeCommand(keys, { command, pages, target: bib.target })} in the text with propose_edit, or call cite again with path and after.`,
        ].filter(Boolean).join(' '),
        ...(diff ? { diff } : {}),
      })
    },
  },
]

// Library tools work on the caller's library and need no project, except `cite`, which writes into one.
for (const tool of libraryTools) {
  tool.role ??= 'viewer'
  tool.project ??= false
}
