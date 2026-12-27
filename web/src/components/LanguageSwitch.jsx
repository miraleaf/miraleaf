import { Globe } from 'lucide-react'
import { useI18n } from '../i18n.js'

// 按钮在当前页面切换，链接保留原有的目标路径、锚点与语言标记。
export function LanguageSwitch({ href, hrefLang, className = '', label, compact = false, onSwitch }) {
  const { t, lang, setLang } = useI18n()
  const next = lang === 'zh' ? 'en' : 'zh'
  const name = label ?? t('language')
  const content = <>
    <Globe size={15} aria-hidden="true" />
    {compact ? <><span>{name}</span><span>{next.toUpperCase()}</span></> : name}
  </>
  const classes = ('language-switch ' + className).trim()
  if (href) return <a className={classes} href={href} hrefLang={hrefLang}>{content}</a>
  return <button type="button" className={classes} aria-label={name} onClick={() => {
    onSwitch?.()
    setLang(next)
  }}>{content}</button>
}
