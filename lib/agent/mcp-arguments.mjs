// Help for MCP discovery only. Keep validation and the compact schemas used by
// the built-in model unchanged. Prefer descriptions already on the Zod inputs.
const shared = {
  path: 'File path relative to the project root.',
  start_line: 'First line to include, counting from 1.',
  end_line: 'Last line to include, counting from 1.',
  line: 'Line number in the source file, counting from 1.',
  quote: 'Exact passage from the project file to anchor the annotation.',
  rationale: 'Why the proposed change is useful to the authors.',
  proposal_id: 'Pending change ID from list_proposals.',
  version_id: 'Saved project version ID from list_versions.',
  request_id: 'Agent request ID from the project queue.',
  reviewer: 'Role assigned to this review in the current round.',
  round_id: 'Peer review round ID returned by review_start.',
  severity: 'How much the issue affects the paper.',
  category: 'Assessment dimension affected by the issue.',
  needs_experiment: 'Whether addressing this issue requires new experiments.',
  title: 'Title of the source.',
  arxiv: 'arXiv identifier of the paper.',
  doi: 'Digital object identifier of the publication.',
  pmid: 'PubMed article identifier.',
  pmcid: 'PubMed Central identifier.',
  isbn: 'International Standard Book Number.',
  item_id: 'Saved source ID from library_search.',
  collection_id: 'Library collection ID from library_collections.',
  authors: 'Author names in publication order.',
  date: 'Publication date or year.',
  venue: 'Journal or conference where the work appeared.',
  abstract: 'Abstract of the work.',
  url: 'Web address of the source.',
  kind: 'Type of source in the library.',
  tags: 'Complete list of tags to assign to the source.',
  note: 'Note to save with this item.',
  page: 'Page number in the cited or annotated source.',
  key: 'BibTeX key used in the manuscript.',
  limit: 'Maximum number of results to return.',
  metrics: 'Measured values keyed by metric name.',
  config: 'Experiment settings keyed by parameter name.',
  repo: 'URL of the code repository.',
  commit: 'Git commit hash for the code used.',
  file: 'Project path of the output file.',
  label: 'LaTeX label of the figure or table.',
  version: 'Dataset version used in the experiment.',
}

const revision = { round_id: 'Revision round ID. Omit to use the current round.' }
const concept = {
  name: 'Concept name as used in the source.',
  type: 'Kind of concept, such as a method or dataset.',
  family: 'Broader group to which this concept belongs.',
}
const help = {
  guide: { topic: 'Workflow name. Omit to list available workflows.' },
  identify_agent: { client_version: 'Version of the connected agent application.' },
  search_project: {
    query: 'Text or pattern to find in project files.',
    regex: 'Interpret the query as a regular expression.',
    path_prefix: 'Only search paths beginning with this prefix.',
  },
  propose_edit: {
    edits: 'Targeted replacements to propose instead of a complete file.',
    old_text: 'Exact existing text to replace. It must occur once in the file.',
    new_text: 'Replacement text. An empty string proposes a deletion.',
    content: 'Entire proposed file when not using targeted replacements.',
  },
  create_file: { content: 'Initial contents to propose for the new file.' },
  list_comments: { include_resolved: 'Include threads already marked as resolved.' },
  add_comment: { text: 'Comment to post on the quoted passage.' },
  reply_comment: {
    comment_id: 'ID of the comment thread to answer.',
    text: 'Reply to post in this thread.',
    resolve: 'Mark the thread resolved after replying.',
  },
  lookup_reference: { query: 'Paper title or bibliographic search terms.' },
  ontology_context: { radius: 'Number of lines around the requested line to consider.' },
  ontology_search: { query: 'Substring to match in the project evidence graph.' },
  ontology_add_claim: { title: 'Short label for the claim.', summary: 'What the quoted claim asserts.' },
  ontology_add_node: {
    kind: 'Type of evidence to register.', title: 'Display name of this evidence.',
    summary: 'What the evidence represents.', source: 'Where the dataset was obtained.',
    runId: 'Identifier assigned to the experiment run.', path: 'Path within the code repository.',
  },
  ontology_link: {
    kind: 'Directed relation between the two evidence nodes.',
    from: 'ID of the source node.', to: 'ID of the destination node.',
  },
  ontology_log_run: {
    runs: 'Structured run records to record or update by run ID.',
    'runs.title': 'Display name for this run.',
    'runs.commit': 'Revision of the code used in this run.',
    'runs.commit.path': 'Path within the code repository.',
    'runs.datasets': 'Datasets and versions used by the run.',
    'runs.artifacts': 'Output files and the claims they support.',
    'runs.datasets.title': 'Name of the dataset.',
    'runs.artifacts.title': 'Name of the output produced by the run.',
    supports: 'Claim IDs supported by this output.',
    'log.text': 'Tabular or JSON Lines results to import.',
    'log.name': 'Log filename including its format extension.',
    'log.prefix': 'Prefix for the imported run identifiers.',
  },
  claim_check: {
    claim_id: 'ID of the manuscript claim being checked.',
    outcome: 'Whether the linked evidence agrees with the claim.',
    note: 'Reason for this finding, including relevant results.',
  },
  openreview_paper: { id: 'Paper ID from the review insights sample.' },
  review_start: { reviewers: 'Reviewer roles to include in the panel.' },
  review_comment: { text: 'Review comment for this passage.', suggestion: 'Proposed improvement for the authors.' },
  submit_review: {
    summary: 'Overall assessment of the manuscript.', strengths: 'Specific strengths of the work.',
    weaknesses: 'Issues affecting the assessment.', 'weaknesses.text': 'What is wrong and why it matters.',
    questions: 'Questions for the authors.', scores: 'Scores on the selected venue’s review scale.',
    soundness: 'Technical soundness score.', presentation: 'Quality of presentation score.',
    contribution: 'Contribution to the field score.', confidence: 'Reviewer confidence in this assessment.',
    recommendation: 'Reviewer recommendation for this submission.',
    actions: 'Ordered revision plan from the chair.', priority: 'Importance of this revision.',
    'actions.text': 'Concrete revision requested of the authors.',
  },
  reply_request: { text: 'Message to show in the agent panel.', progress: 'Display the message as a progress update.' },
  finish_request: { text: 'Closing answer to the requester.', failed: 'Mark the request as unsuccessful.' },
  revision_points: revision,
  revision_respond: { ...revision, response: 'New draft reply to the selected reviewer point.' },
  revision_import: {
    text: 'Decision letter with the reviewer comments.', journal: 'Journal handling the revision.',
    manuscript: 'Manuscript identifier assigned by the journal.',
  },
  revision_letter: { ...revision, format: 'Output format for the response letter.' },
  ai_use_statement: { style: 'Disclosure format for the intended audience.', language: 'Language of the draft statement.' },
  citation_contexts: { offset: 'Number of matching citation contexts to skip.' },
  citation_record: {
    verdict: 'How well the cited source supports the manuscript statement.',
    quote: 'Exact supporting or conflicting passage in the cited work.',
    note: 'Explanation of the citation verdict.',
  },
  put_file: {
    data_base64: 'Base64-encoded file contents for a binary upload.',
    text: 'Plain text contents for a text file.', run: 'Experiment run ID associated with this file.',
  },
  library_search: { query: 'Terms to find in saved sources and notes.', tag: 'Restrict results to items with this tag.' },
  library_add: { file_name: 'Original filename for identifying an imported source.', first_page: 'First page text for identifying the publication.' },
  library_update: {
    cite_key: 'New citation key for this item.', add_tags: 'Tags to add without replacing others.',
    remove_tags: 'Tags to remove from this item.', append_note: 'Text to append to the existing note.',
  },
  library_create_collection: { name: 'Name of the new collection.' },
  library_copy: { collection_id: 'Destination collection ID.' },
  library_link: {
    from: 'Source item ID.', to: 'Related item ID in the same collection.',
    concept: 'Concept to link to instead of a second item.', ...concept,
    kind: 'Relationship from the source to the target.', remove: 'Remove the specified relationship.',
  },
  library_set_references: {
    pages: 'Text of the bibliography pages in reading order.',
    references: 'Structured bibliography entries instead of page text.', year: 'Publication year of this reference.',
  },
  library_annotate: { text: 'Passage to highlight in the saved source.' },
  library_apply_extraction: {
    answers: 'Findings for the collection’s comparison questions.',
    key: 'Aspect key returned by library_aspects.', stated: 'Whether the source explicitly gives this information.',
    summary: 'Answer based on the source.', evidence: 'Passages supporting this answer.',
    quote: 'Verbatim quotation from the source.', concepts: 'Concepts identified in the source.', ...concept,
    relation: 'How the work relates to this concept.', links: 'Relationships to other saved works.',
    kind: 'Type of relationship between the sources.', to: 'Target item ID in this collection.',
  },
  library_published: { apply: 'Replace the saved metadata with the matched publication record.' },
  cite: {
    item_ids: 'Library item IDs to cite together.', after: 'Exact text after which to propose the citation.',
    command: 'LaTeX citation command without the leading backslash.',
  },
}

export function describeMcpInputs(tool, schema) {
  const descriptions = help[tool] ?? {}
  function visit(node, prefix) {
    for (const [name, field] of Object.entries(node.properties ?? {})) {
      const path = prefix + name
      const text = descriptions[path] ?? descriptions[name] ?? shared[name]
      if (!field.description && typeof text === 'string') field.description = text
      visit(field.items ?? field, path + '.')
    }
  }
  visit(schema, '')
  return schema
}
