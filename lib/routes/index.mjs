import { mountRevision } from './revision.mjs'
import { mountSubmission } from './submission.mjs'
import { mountLibraryImport } from './library-import.mjs'
import { mountBibliography } from './bibliography.mjs'

/**
 * Routes of features that live in their own files (lib/app.mjs holds the
 * rest). Each gets the same context: the services createApp was given and
 * its middlewares (`signedIn`, the token scopes, `project(need)`, `wrap`).
 */
export function mountFeatureRoutes(app, context) {
  for (const mount of [mountRevision, mountSubmission, mountLibraryImport, mountBibliography]) mount(app, context)
}
