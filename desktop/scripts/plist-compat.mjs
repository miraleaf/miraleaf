import { register } from 'node:module'
import { isMainThread } from 'node:worker_threads'

if (isMainThread) register(import.meta.url)

// electron-builder and @electron/universal still expect plist's old default export.
// Adapt the patched module for packaging. The app itself has no dependency on it.
export async function resolve(specifier, context, nextResolve) {
  const resolved = await nextResolve(specifier, context)
  if (specifier !== 'plist') return resolved
  const target = JSON.stringify(resolved.url)
  const source = `import * as plist from ${target}; export default plist; export * from ${target};`
  return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
}
