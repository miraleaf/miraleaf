import { AppWindow, SquareArrowOutUpRight } from 'lucide-react'
import { bridge } from '../desktop.js'
import { useI18n } from '../i18n.js'

// 旧版桌面会把新链接当作没有本机 PDF 和编译能力的普通弹窗。
export function DesktopWindowButton({ href, label, name, children, className = 'ghost small' }) {
  const { t } = useI18n()
  if (!bridge?.multiWindow) return null
  const Icon = href === '/' ? AppWindow : SquareArrowOutUpRight
  const title = t(label)
  return <button type="button" className={`desktop-window-button ${className}`}
    title={title} aria-label={name ? `${title} · ${name}` : title}
    onMouseDown={event => event.preventDefault()} onClick={() => window.open(href, '_blank', 'noopener')}>
    <Icon size={15} aria-hidden="true" />{children}
  </button>
}
