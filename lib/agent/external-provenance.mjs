import { z } from 'zod'
import { HttpError } from '../model.mjs'
import { parseRunLog } from '../../shared/runlog.js'

/**
 * The provenance of the paper's numbers for agents: log the runs an
 * experiment loop made straight into the project's experiment graph, and
 * check a claim — its numbers and wording held to the runs and results linked
 * to it. Confirming a claim is a person's (the Ontology panel); an agent's
 * check is recorded as `agent-checked` with what it found.
 */

const metrics = z.record(z.string().max(80), z.union([z.number(), z.string().max(80)]))
const run = z.object({
  runId: z.string().trim().min(1).max(180).describe('The run\'s own id: the same id logged again updates the run.'),
  title: z.string().trim().min(1).max(160).optional(), summary: z.string().max(1600).optional().describe('What was tried, and why.'),
  status: z.string().max(40).optional().describe('keep, discard, crash … — discarded and crashed runs stay in the graph but out of sight.'),
  metrics: metrics.optional(), config: z.record(z.string().max(80), z.unknown()).optional(),
  commit: z.object({ commit: z.string().regex(/^(?:[a-f\d]{7,40}|[a-f\d]{64})$/i), repo: z.url({ protocol: /^https?$/ }).optional(), path: z.string().max(240).optional() }).optional(),
  datasets: z.array(z.object({ title: z.string().min(1).max(160), version: z.string().min(1).max(180) })).max(20).optional(),
  artifacts: z.array(z.object({ title: z.string().min(1).max(160), file: z.string().max(240).optional(), label: z.string().max(120).optional(), metrics: metrics.optional(), supports: z.array(z.uuid()).max(50).optional() })).max(50).optional(),
})

export const provenanceTools = [
  {
    name: 'ontology_log_run',
    title: 'Log experiment runs',
    effect: 'change',
    role: 'editor',
    description: 'Log experiment runs into the paper\'s experiment graph: each with its id, metrics, settings, status (keep, discard, crash), the commit it ran at, its datasets and the result files or figures it produced (artifacts, linked to the claims they support). Logging a run id again updates it. Use it from an experiment loop, or to bring in runs read from a tracker; a claim\'s numbers are then checked against these metrics (number-mismatch).',
    input: z.object({
      runs: z.array(run).min(1).max(200).optional(),
      log: z.object({ text: z.string().max(2_000_000), name: z.string().max(200).default('results.tsv'), prefix: z.string().max(60).optional() }).optional()
        .describe('A loop\'s whole log file instead: results.tsv (commit, metric, status, description), any CSV or TSV with a header, or JSON Lines; a row without an id is named after the file and its line.'),
    }),
    async run({ projectId, user, services }, { runs: given, log }) {
      if (Boolean(given) === Boolean(log)) throw new HttpError(400, 'give runs or log, one of them')
      let runs = given
      if (log) {
        // More rows than one call logs are refused before they are read (as are a line or a row too long to be a log's).
        try { runs = parseRunLog(log.text, log.name, { prefix: log.prefix, maxRuns: 2000 }) } catch (error) { throw new HttpError(400, `log: ${error.message}`) }
        if (!runs.length) throw new HttpError(400, 'log: no runs in it')
      }
      const made = services.ontology.ingestRuns(projectId, user, runs)
      return { logged: made.length, runs: made.map((entry, index) => ({ runId: runs[index].runId, node: entry.run, artifacts: entry.artifacts.length || undefined })) }
    },
  },
  {
    name: 'claim_check',
    title: 'Record claim verification',
    effect: 'change',
    role: 'editor',
    description: 'Record what you found when you held a claim of the paper (ontology_context gives each claim with its linked results, runs and metrics) to its evidence: outcome consistent (every number is in the linked metrics, rounded the way the text rounds, and the wording is no stronger than the results), inconsistent (a number differs, a best seed is reported as a mean, a difference is computed wrong, the wording overstates) or unbacked (no run or result carries the number). Say in note what you compared. It marks the claim agent-checked; only a person confirms a claim. Also comment on the sentence (add_comment) when it is not consistent.',
    input: z.object({ claim_id: z.uuid(), outcome: z.enum(['consistent', 'inconsistent', 'unbacked']), note: z.string().min(1).max(1000) }),
    async run({ projectId, user, services }, { claim_id, outcome, note }) {
      const node = services.ontology.graph(projectId).nodes.find(candidate => candidate.id === claim_id)
      if (node?.kind !== 'claim') throw new HttpError(404, 'no such claim: ontology_overview lists them')
      const { verification } = services.ontology.verifyClaim(projectId, user, claim_id, { state: 'agent-checked', outcome, note })
      if (verification.state === 'confirmed') return { claim: claim_id, state: 'confirmed', outcome: verification.checked.outcome, note: 'Recorded beside the confirmation a person gave this text, which stands.' }
      return { claim: claim_id, state: verification.state, outcome: verification.outcome, note: 'Recorded as checked by you. A person confirms it in the Ontology panel.' }
    },
  },
]
