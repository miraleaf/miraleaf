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

// Strings of plugins (web/src/plugins/*.strings.js, web/src/plugins.js); none in a plain install.
const pluginStrings = Object.values(import.meta.glob('../plugins/*.strings.js', { eager: true, import: 'default' }))

/** Dictionaries kept next to their feature instead of in web/src/i18n.js. */
export const featureStrings = [submit, checks, revision, exportStrings, libraryImport, visual, reviewerJournal, desktop, references, agents, email, research, ...pluginStrings]
