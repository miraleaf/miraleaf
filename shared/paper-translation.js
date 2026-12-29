// 一个请求只包含一页内相邻的句子。限制单批大小以免长论文被模型截断。
export const MAX_SENTENCES = 48
export const MAX_CHARS = 3600
export const MAX_SENTENCE = 1200
export const MAX_CAPTION_CONTEXT = 960

export function translationBatches(sentences) {
  const batches = []
  let batch = [], chars = 0
  for (const sentence of sentences) {
    if (batch.length >= MAX_SENTENCES || chars + sentence.length > MAX_CHARS) {
      batches.push(batch)
      batch = []
      chars = 0
    }
    batch.push(sentence)
    chars += sentence.length
  }
  if (batch.length) batches.push(batch)
  return batches
}

// 表注常在几十个单元格之后，可能已分到下一批。同页图表的说明只用作上下文，
// 不占译文编号。续传时按已保存的句子数重新定位每个短标签。
export function translationRequests(blocks, completed = 0) {
  const captions = [], labels = new Set(), parts = []
  for (const block of blocks) {
    const text = block.sentences.join(' ')
    if (/^(?:table|tab\.?|figure|fig\.?)\s*[A-Z]?\d+[a-z]?\s*[.:：]/i.test(text)) captions.push(block)
    else if (block.lines === 1 && block.sentences.length === 1 && text.length <= 36 &&
      block.width <= 16 * block.size && !/[?!。！？]/.test(text)) labels.add(parts.length)
    parts.push(...block.sentences)
  }
  let offset = completed
  return translationBatches(parts.slice(completed)).map(segments => {
    const short = segments.flatMap((_, i) => labels.has(offset + i) ? [i] : [])
    offset += segments.length
    if (!short.length || !captions.length) return { segments }
    // 已在本批中的表注不能再作为上下文重复发送，否则模型可能误跳过末项。
    const other = captions.flatMap(b => b.sentences.filter(s => !segments.includes(s)))
    const context = other.join('\n').slice(0, MAX_CAPTION_CONTEXT)
    return { segments, labels: short, ...(context && { captions: context }) }
  })
}
