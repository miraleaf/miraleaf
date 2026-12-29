import { useState } from 'react'
import { Rss, X } from 'lucide-react'
import { Modal } from './Modal.jsx'
import { useI18n } from '../i18n.js'
import { navigate } from '../navigation.js'
import { researchTopics } from '../researchTopics.js'

export function ResearchTopics({ manuscript, entries, user }) {
  const { lang, t } = useI18n()
  const zh = lang === 'zh'
  const [choices, setChoices] = useState(null)
  const [topic, setTopic] = useState('')
  const label = zh ? '按论文主题订阅' : 'Follow research topics'
  function open() {
    const list = researchTopics(manuscript?.(), entries)
    setChoices(list)
    setTopic(list[0]?.text ?? '')
  }
  function draft() {
    const message = zh ? `请追踪与「${topic.trim()}」相关的新论文，优先关注直接相关的方法、实验与新进展。`
      : `Track new papers on “${topic.trim()}”, especially relevant methods, experiments and recent advances.`
    navigate('/subscriptions?new=1', { researchDraft: { user, message } })
  }
  const origins = zh ? { title: '论文标题', shared: '共同主题', reference: '参考文献' }
    : { title: 'Manuscript', shared: 'Common topic', reference: 'Reference' }
  return <>
    <button className="link small refs-topics" onClick={open}><Rss size={13}/>{label}</button>
    {choices && <Modal label={label} onClose={() => setChoices(null)}>
      <div className="modal topic-dialog">
        <div className="row between"><h3>{label}</h3><button className="ghost tiny" aria-label={t('uxClose')} onClick={() => setChoices(null)}><X size={14}/></button></div>
        {choices.map(({ text, origin }) => <button key={text} className="topic-option small" aria-pressed={text === topic} onClick={() => setTopic(text)}>
          <span>{origins[origin]}</span>{text}
        </button>)}
        <label>{zh ? '关注的主题' : 'Research topic'}
          <textarea rows={2} value={topic} maxLength={300} onChange={e => setTopic(e.target.value)}/>
        </label>
        <p className="small muted">{zh ? '只把上方主题带入订阅草稿。你可以继续修改，确认后才会订阅。'
          : 'Only this topic goes into the draft. Edit and confirm it before subscribing.'}</p>
        <button className="primary" disabled={!topic.trim()} onClick={draft}>{zh ? '预览订阅草稿' : 'Preview subscription draft'}</button>
      </div>
    </Modal>}
  </>
}
