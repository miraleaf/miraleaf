import { createContext, useContext } from 'react'
import { useI18n } from '../i18n.js'

export const FeedbackContext = createContext(null)

// 仅启用相应插件且登录后显示。弹窗独立于报错控件，重试或任务被领取不会丢失草稿。
export function Feedback({ area='other', diagnostic, account=false }) {
  const show = useContext(FeedbackContext)
  const {lang} = useI18n()
  if (!show) return null
  return <button type="button" className="link small" onClick={()=>show({area,diagnostic,account})}>
    {account ? (lang==='zh'?'产品反馈与记录':'Feedback and history') : (lang==='zh'?'反馈':'Give feedback')}
  </button>
}
