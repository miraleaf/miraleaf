import { useLayoutEffect, useReducer } from 'react'

// The project owns the queues so leaving a tool doesn't lose an in-flight save.
// Keep only the latest change per field. Exports wait for the queue to drain.
function createDraft(saveField) {
  const fields = new Map()
  const draft = {
    fields, pending: null, error: '', saved: false,
    change(key, value) {
      fields.set(key, value)
      draft.saved = false
      draft.notify?.()
    },
    discard(key) {
      if (draft.pending) return
      fields.delete(key)
      draft.error = ''
      draft.notify?.()
    },
    save() {
      if (draft.pending) return draft.pending
      if (!fields.size) return Promise.resolve(true)
      draft.error = ''
      draft.pending = write().finally(() => {
        draft.pending = null
        draft.notify?.()
      })
      draft.notify?.()
      return draft.pending
    },
  }

  async function write() {
    try {
      while (fields.size) {
        const [key, value] = fields.entries().next().value
        const result = await saveField(key, value)
        // New typing during the request must survive the earlier acknowledgement.
        if (fields.get(key) === value) fields.delete(key)
        draft.notify?.(result)
      }
      draft.saved = true
      return true
    } catch (problem) {
      draft.error = problem.message
      return false
    }
  }
  return draft
}

export function useSubmissionDraft(queues, id, saveField, onSaved) {
  const [, render] = useReducer(n => n + 1, 0)
  const draft = id && (queues.get(id) ?? createDraft(saveField))
  useLayoutEffect(() => {
    if (!draft) return
    queues.set(id, draft)
    draft.notify = result => {
      if (result) onSaved(result)
      render()
    }
    return () => { delete draft.notify }
  }, [draft, queues, id, onSaved])
  return draft
}
