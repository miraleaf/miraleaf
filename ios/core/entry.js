import { flowDocument } from '../../shared/flowdoc.js'
import { subscriptionClient } from '../../shared/subscription-client.js'
import { parseReferences } from '../../shared/capture.js'
import { createCollab } from './collab.js'
import { aiBlocks } from './ai-reply.js'

/**
 * What the iOS app runs in JavaScriptCore: the paper's files in, the flow of
 * display blocks out (shared/flowdoc.js). Strings both ways, so nothing but
 * JSON crosses between Swift and JavaScript.
 */
/**
 * The collaboration documents (ios/core/collab.js). Objects in, JSON out: `call(name, json)` runs one of its
 * functions with the arguments given as a JSON array and answers with JSON.
 */
const collab = createCollab()
globalThis.MiraleafCollab = { call: (name, args) => JSON.stringify(collab[name](...JSON.parse(args)) ?? null) }

const research = { ...subscriptionClient, aiBlocks, parseReferences }
globalThis.MiraleafResearch = {
  call: (name, args) => JSON.stringify(research[name](...JSON.parse(args))),
}

globalThis.MiraleafCore = {
  flow(textsJson, main, optionsJson) {
    return JSON.stringify(flowDocument(JSON.parse(textsJson), main, JSON.parse(optionsJson || '{}')))
  },
}
