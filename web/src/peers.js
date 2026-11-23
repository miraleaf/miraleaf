/**
 * What another client says about its user in a file's awareness (y-websocket) is that client's word: y-codemirror
 * draws the colour into a style attribute and the name as a caret label. Before the binding reads the states, each
 * one of another client is tidied: a colour that is not a hex colour (a whole style rule, say) becomes the one this
 * page gives that id, and a name is cut to a label's length.
 */
const HEX = /^#[0-9a-f]{3,8}$/i

export function peerUser(user, colorOf) {
  const given = user && typeof user === 'object' ? user : {}
  const color = HEX.test(String(given.color ?? '')) ? given.color : colorOf(given.id ?? '')
  const colorLight = HEX.test(String(given.colorLight ?? '')) ? given.colorLight : /^#[0-9a-f]{6}$/i.test(color) ? `${color}33` : color
  return { id: given.id, name: String(given.name ?? 'Anonymous').slice(0, 40), color, colorLight }
}

/** Tidy the states of the other clients in place: on the awareness 'change' event, registered before the binding's own listener. */
export function tidyPeers(awareness, colorOf) {
  for (const [client, state] of awareness.getStates()) {
    if (client === awareness.clientID || !state || typeof state !== 'object' || state.user == null) continue
    state.user = peerUser(state.user, colorOf)
  }
}
