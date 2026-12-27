import { mountCaptures } from './captures.mjs'
import { mountRevision } from './revision.mjs'
import { mountSubmission } from './submission.mjs'
import { mountLibraryImport } from './library-import.mjs'
import { mountBibliography } from './bibliography.mjs'
import { mountGithub } from './github.mjs'
import { mountAgentPlugins } from './agent-plugins.mjs'
import { mountAiUse } from './aiuse.mjs'
import { mountGenerated } from './generated.mjs'
import { mountSubscriptions } from './subscriptions.mjs'

/**
 * Routes of features that live in their own files (lib/app.mjs holds the
 * rest). Each gets the same context: the services createApp was given and
 * its middlewares (`signedIn`, the token scopes, `project(need)`, `wrap`).
 */
export function mountFeatureRoutes(app, context) {
  for (const mount of [mountCaptures, mountRevision, mountSubmission, mountLibraryImport, mountBibliography, mountGithub, mountAgentPlugins, mountAiUse, mountGenerated, mountSubscriptions]) mount(app, context)
}
