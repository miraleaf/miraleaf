import SwiftUI

/// A block being edited where it stands, as a stretch of its file's live document: every letter typed here goes out
/// as it is typed (the web's source editor shows it at once, with this caret), and what others type in the same
/// paragraph comes in under the caret. As everywhere in a live document there is nothing to save: *Done* leaves it.
///
/// Line breaks of a paragraph's source are shown as spaces, one character for one, so a place in the view is a place
/// in the file.
struct LiveBlockEditor: View {
    let target: EditTarget
    let anchor: Int
    let store: PaperStore
    @State private var tools = WritingTools()
    var size: CGFloat = 18
    /// A heading is typed in its own weight.
    var bold = false
    /// The box stands a little outside the text's column; not where the column's edge is a table's.
    var outset = true

    /// Where the block stands in its file now.
    private var range: NSRange? {
        // Read so that the view follows the file's text and its connection.
        let _ = store.texts[target.path]
        return store.collab.range(target.fileId, anchor)
    }

    /// The block as the document has it now.
    private var source: String? {
        guard let range, let text = store.collab.text(target.fileId) as NSString?, range.location + range.length <= text.length else { return nil }
        let block = text.substring(with: range)
        return target.code ? block : block.replacingOccurrences(of: "\r\n", with: "  ").replacingOccurrences(of: "\n", with: " ")
    }

    /// The others whose caret stands in this block.
    private var peers: [Peer] {
        guard let range else { return [] }
        return (store.collab.peers[target.fileId] ?? []).compactMap { peer in
            guard let head = peer.head, head >= range.location, head <= range.location + range.length else { return nil }
            return Peer(client: peer.client, userId: peer.userId, name: peer.name, color: peer.color, anchor: nil, head: head - range.location)
        }
    }

    var body: some View {
        let shown = self.source
        VStack(alignment: .trailing, spacing: 6) {
            if let shown {
                LiveTextView(text: shown, tools: tools,
                             font: target.code ? .monospacedSystemFont(ofSize: 14, weight: .regular) : Theme.paperUI(size, bold: bold),
                             scrolls: false, prose: !target.code, focusOnAppear: true, peers: peers,
                             onEdit: { start, remove, insert, _ in
                                 guard let range = store.collab.range(target.fileId, anchor) else { return }
                                 store.collab.edit(target.fileId, start: range.location + start, remove: remove, insert: insert)
                                 if let file = store.file(target.path), let text = store.collab.text(target.fileId) { store.typed(file, text) }
                             },
                             onSelect: { from, to in
                                 guard let from, let to, let range = store.collab.range(target.fileId, anchor) else {
                                     store.collab.cursor(target.fileId, anchor: nil, head: nil)
                                     return
                                 }
                                 store.collab.cursor(target.fileId, anchor: range.location + from, head: range.location + to)
                             },
                             onCompose: { store.collab.hold(target.fileId, $0) })
            }
            HStack(spacing: 6) {
                // In step now, or typed into the document kept here until the connection is back.
                let online = store.collab.online.contains(target.fileId)
                Circle().fill(online ? Theme.green : Theme.amber).frame(width: 7, height: 7)
                Text(online ? "Live" : "Offline").font(.ui(.footnote, .medium)).foregroundStyle(online ? Theme.green : Theme.amber)
                Spacer()
                Button("Done") { store.cancelEdit() }.buttonStyle(.clientPrimary)
            }
            .font(.ui(.footnote, .medium)).controlSize(.small)
        }
        .insertTools(tools, store: store)
        .onAppear { tools.done = { [weak store = store] in store?.cancelEdit() } }
        .padding(8)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.accentColor.opacity(0.6), lineWidth: 1))
        .shadow(color: Theme.shadow.opacity(0.07), radius: 6, y: 2)
        .padding(.horizontal, outset ? -8 : 0)
        // The block is no longer in the file (removed elsewhere): the edit is over, the page shows what the files hold.
        .onChange(of: shown == nil, initial: true) { _, gone in if gone { store.cancelEdit() } }
    }
}
