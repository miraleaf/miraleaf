import { useState } from 'react'
import { ClipboardCheck, FileDown, MessagesSquare, Send } from 'lucide-react'
import { useI18n } from '../i18n.js'
import { ChecksTab } from './submit/ChecksTab.jsx'
import { RevisionTab } from './submit/RevisionTab.jsx'
import { ExportTab } from './submit/ExportTab.jsx'

const STORE = 'miraleaf.submitTab'
const TABS = { checks: ChecksTab, revision: RevisionTab, export: ExportTab }

/**
 * Everything between "the paper is written" and "the journal has it": checks
 * before submitting, the revision round after the reviews come back, exports.
 * Each tab is one feature; all get the props the workspace gives the panel.
 */
export function SubmitPanel(props) {
  const { t } = useI18n()
  const [tab, setTab] = useState(() => { try { const stored = localStorage.getItem(STORE); return TABS[stored] ? stored : 'checks' } catch { return 'checks' } })
  const choose = key => { setTab(key); try { localStorage.setItem(STORE, key) } catch { /* private mode */ } }
  const tabs = [['checks', ClipboardCheck, t('submitChecks')], ['revision', MessagesSquare, t('submitRevision')], ['export', FileDown, t('submitExport')]]
  const Tab = TABS[tab]
  return (
    <div className="panel submit-panel">
      <div className="panel-head">
        <Send size={15} /><span className="strong">{t('submit')}</span>
        <span className="grow" />
        <div className="segmented small">
          {tabs.map(([key, Icon, label]) => (
            <button key={key} className={tab === key ? 'on' : ''} onClick={() => choose(key)}><Icon size={12} />{label}</button>
          ))}
        </div>
      </div>
      <Tab {...props} />
    </div>
  )
}
