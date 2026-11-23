// The Miraleaf site sends the user here after they allow the clipper, with a library-only token in the fragment.
import { connect, t } from './popup-lib.js'

const params = new URLSearchParams(location.hash.slice(1))
history.replaceState(null, '', location.pathname)
const title = document.getElementById('title')
const body = document.getElementById('body')
if (params.get('token') && params.get('server')) {
  await connect({ server: params.get('server'), token: params.get('token'), user: params.get('user') ?? '' })
  title.textContent = t('connectedTitle')
  body.textContent = t('connectedBody').replace('{user}', params.get('user') ?? '').replace('{server}', new URL(params.get('server')).host)
} else {
  title.textContent = t('notConnected')
}
