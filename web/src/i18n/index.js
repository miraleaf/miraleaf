import visitor from './visitor.js'
import workspace from './workspace.js'
import discovery from './discovery.js'
import submit from './submit.js'
import checks from './checks.js'
import revision from './revision.js'
import exportStrings from './export.js'
import libraryImport from './library-import.js'
import visual from './visual.js'
import reviewerJournal from './reviewer-journal.js'
import desktop from './desktop.js'
import references from './references.js'
import agents from './agents.js'
import email from './email.js'
import research from './research.js'
import projectImport from './project-import.js'

/** Dictionaries kept next to their feature instead of in web/src/i18n.js. */
export const featureStrings = [visitor, submit, checks, revision, exportStrings, libraryImport, visual, reviewerJournal, desktop, references, agents, email, research, projectImport, workspace, discovery]
