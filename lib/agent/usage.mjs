/**
 * AI usage is metered in cost-weighted tokens, so that a plan's monthly
 * allowance costs the same whatever the mix of input and output: one unit is
 * one uncached input token; cached input and output are scaled by their price
 * relative to it (config.ai.weights).
 */

const first = (usage, names) => {
  for (const name of names) if (Number.isFinite(usage?.[name])) return usage[name]
  return undefined
}

/**
 * Split a provider usage object into uncached input, cached input and output.
 * Anthropic-style usage reports cache reads beside `input_tokens`; OpenAI-style
 * usage reports them as a part of the prompt tokens.
 */
export function splitUsage(usage) {
  if (!usage) return { input: 0, cached: 0, output: 0 }
  const output = first(usage, ['outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens']) ?? 0
  const total = first(usage, ['totalTokens', 'total_tokens'])
  let input = first(usage, ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens']) ?? (total === undefined ? 0 : Math.max(0, total - output))
  const beside = first(usage, ['cacheReadInputTokens', 'cache_read_input_tokens', 'cacheReadTokens', 'cache_read_tokens'])
  const within = first(usage, ['cachedInputTokens', 'cached_input_tokens', 'cachedTokens', 'cached_tokens', 'promptCacheHitTokens', 'prompt_cache_hit_tokens'])
  let cached = 0
  if (beside !== undefined) cached = beside
  else if (within !== undefined) { cached = Math.min(within, input); input -= cached }
  // Writing to the cache is billed as ordinary input (DeepSeek Harness reports it as `cacheWriteTokens`).
  input += first(usage, ['cacheCreationInputTokens', 'cache_creation_input_tokens', 'cacheWriteTokens', 'cache_write_tokens']) ?? 0
  return { input, cached, output }
}

export function weigh(usage, weights) {
  const { input, cached, output } = splitUsage(usage)
  return input + cached * weights.cached + output * weights.output
}
