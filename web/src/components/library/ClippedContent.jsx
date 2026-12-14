import { ExternalLink } from 'lucide-react'
import { useI18n } from '../../i18n.js'
import { webUrl } from '../../../../shared/capture.js'

/** Every link came from a captured page or an import. Render text as text and only open HTTP(S) targets. */
export function ClippedContent({ item, reading = false }) {
  const { t } = useI18n()
  const images = [...new Set((item.images ?? []).filter(src => webUrl(src)))]
  const links = [...new Set((item.links ?? []).filter(url => webUrl(url)))]
  return <>
    {item.quote && <blockquote className="library-quote">{item.quote}</blockquote>}
    {['abstract', 'excerpt'].map(field => item[field] && item[field] !== item.quote && (
      <details key={field} open={reading || field === 'excerpt' || (item.kind !== 'paper' && !item.excerpt)}>
        <summary className="small muted">{t(field === 'abstract' ? 'libAbstract' : 'libExcerpt')}</summary>
        <p className="library-text">{item[field]}</p>
      </details>
    ))}
    {webUrl(item.quotedUrl) && <a className="row gap-s small" href={item.quotedUrl} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={13} />{t('libSourcePage')}
    </a>}
    {images.length > 0 && <div className="library-images">{images.map((src, index) => (
      <a key={src} href={src} target="_blank" rel="noopener noreferrer" aria-label={t('libOpenImage') + ' ' + (index + 1)}>
        <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
      </a>
    ))}</div>}
    {links.length > 0 && <details className="clip-links"><summary className="small muted">{t('libSourceLinks')} · {links.length}</summary>
      {links.map(url => <a key={url} className="small" href={url} target="_blank" rel="noopener noreferrer">{url}</a>)}
    </details>}
  </>
}
