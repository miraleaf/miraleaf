import '../core/entry.js'
import { documentDraft, meetingDraft } from '../../shared/capture-processing.js'
import { summaryPrompt, localSummary } from '../../shared/spoken-minutes.js'
import { minutesRequests, minutesResponse } from '../../shared/meeting-outline.js'

// Older clients still use these transforms. Include them only in compatibility checks.
const capture = { documentDraft, meetingDraft, summaryPrompt, localSummary, minutesRequests, minutesResponse }
const core = globalThis.MiraleafResearch
globalThis.MiraleafResearch = {
  call: (name, args) => Object.hasOwn(capture, name)
    ? JSON.stringify(capture[name](...JSON.parse(args)))
    : core.call(name, args),
}
