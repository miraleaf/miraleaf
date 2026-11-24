import net from 'node:net'

/**
 * A stand-in SMTP server for tests: plain text (no TLS, no login), it accepts
 * every message and keeps it, decoded, so a test can read what was mailed.
 * `next()` waits for the next message not yet taken.
 */
export async function startMockSmtp() {
  const messages = []
  const waiting = []
  let taken = 0
  const server = net.createServer(socket => {
    let buffer = ''
    let data = null
    let envelope = { from: '', to: [] }
    const say = line => socket.write(`${line}\r\n`)
    say('220 mock ESMTP')
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8')
      while (true) {
        if (data !== null) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) return
          data += buffer.slice(0, end)
          buffer = buffer.slice(end + 5)
          const message = { ...envelope, ...parse(data.replace(/^\.\./gm, '.')) }
          messages.push(message)
          waiting.shift()?.()
          data = null
          envelope = { from: '', to: [] }
          say('250 queued')
          continue
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const verb = line.slice(0, 4).toUpperCase()
        if (verb === 'EHLO') { say('250-mock'); say('250-8BITMIME'); say('250 SMTPUTF8') }
        else if (verb === 'HELO') say('250 mock')
        else if (verb === 'MAIL') { envelope.from = line.match(/<([^>]*)>/)?.[1] ?? ''; say('250 ok') }
        else if (verb === 'RCPT') { envelope.to.push(line.match(/<([^>]*)>/)?.[1] ?? ''); say('250 ok') }
        else if (verb === 'DATA') { data = ''; say('354 go on') }
        else if (verb === 'QUIT') { say('221 bye'); socket.end() }
        else say('250 ok')
      }
    })
    socket.on('error', () => {})
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `smtp://127.0.0.1:${server.address().port}`,
    messages,
    async next(timeoutMs = 5000) {
      if (messages.length <= taken) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('no mail arrived')), timeoutMs)
          waiting.push(() => { clearTimeout(timer); resolve() })
        })
      }
      return messages[taken++]
    },
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

/** Headers and the decoded text of a message: one part, or text and HTML alternatives (`html` then holds the second). */
function parse(raw) {
  const split = raw.indexOf('\r\n\r\n')
  const head = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ')
  let body = raw.slice(split + 4)
  const headers = Object.fromEntries(head.split('\r\n').map(line => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]))
  const boundary = (headers['content-type'] ?? '').match(/^multipart\/[^;]+;.*boundary="?([^";]+)"?/i)?.[1]
  if (boundary) {
    const parts = body.split(`--${boundary}`).slice(1, -1).map(part => parse(part.replace(/^\r\n/, '')))
    const of = type => parts.find(part => (part.headers['content-type'] ?? '').toLowerCase().startsWith(type))?.text
    return { headers, subject: decodeWords(headers.subject ?? ''), text: of('text/plain') ?? '', html: of('text/html') ?? '' }
  }
  const encoding = (headers['content-transfer-encoding'] ?? '').toLowerCase()
  if (encoding === 'base64') body = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
  else if (encoding === 'quoted-printable') body = Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8')
  return { headers, subject: decodeWords(headers.subject ?? ''), text: body.replace(/\r\n$/, '') }
}

/** RFC 2047 encoded words (`=?UTF-8?B?…?=`, `=?UTF-8?Q?…?=`). */
function decodeWords(value) {
  return value.replace(/=\?utf-8\?([bq])\?([^?]*)\?=\s*/gi, (_, kind, text) => kind.toLowerCase() === 'b'
    ? Buffer.from(text, 'base64').toString('utf8')
    : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8'))
}
