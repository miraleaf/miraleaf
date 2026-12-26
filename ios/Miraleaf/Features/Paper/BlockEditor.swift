import SwiftUI

/// A block being edited where it stands: its LaTeX source in the page's own type. In a file followed live it is a
/// stretch of the live document (LiveBlockEditor: letter by letter, nothing to save); elsewhere it is saved when
/// one says so.
struct BlockEditor: View {
    let target: EditTarget
    let store: PaperStore
    var size: CGFloat = 17
    var bold = false
    var outset = true

    var body: some View {
        if let anchor = store.editAnchor { LiveBlockEditor(target: target, anchor: anchor, store: store, size: size, bold: bold, outset: outset) }
        else { SavedBlockEditor(target: target, store: store, size: size, bold: bold, outset: outset) }
    }
}

/// The editor of a block in a file that is not followed live. Line breaks of the source inside a paragraph are shown
/// as spaces (TeX reads them so); what is not touched keeps them.
struct SavedBlockEditor: View {
    let target: EditTarget
    let store: PaperStore
    var size: CGFloat = 17
    var bold = false
    var outset = true
    @State private var shown = ""
    @State private var draft = ""
    @State private var saving = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            TextEditor(text: $draft)
                .font(target.code ? .system(size: 14, design: .monospaced) : Theme.paper(size, bold: bold))
                .lineSpacing(target.code ? 2 : 5)
                .scrollContentBackground(.hidden)
                .scrollDisabled(true)
                .fixedSize(horizontal: false, vertical: true)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(target.code)
                .focused($focused)
                .padding(.horizontal, -5)
                .padding(.vertical, -8)
            HStack(spacing: 10) {
                if let error { Text(error).font(.ui(.caption)).foregroundStyle(Theme.red).lineLimit(2) }
                Spacer()
                Button("Cancel") { store.cancelEdit() }.buttonStyle(.client)
                Button {
                    save()
                } label: {
                    if saving { ProgressView().controlSize(.small) } else { Text("Save") }
                }
                .buttonStyle(.clientPrimary).disabled(saving)
            }
            .font(.ui(.footnote, .medium)).controlSize(.small)
        }
        .padding(8)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.accentColor.opacity(0.6), lineWidth: 1))
        .padding(.horizontal, outset ? -8 : 0)
        .onAppear {
            // One character for one, so offsets in the shown text are offsets in the file.
            shown = target.code ? target.original : target.original.replacingOccurrences(of: "\r\n", with: "  ").replacingOccurrences(of: "\n", with: " ")
            draft = shown
            focused = true
        }
    }

    private func save() {
        saving = true
        error = nil
        Task {
            do { try await store.save(target, shown: shown, edited: draft) } catch { self.error = error.localizedDescription }
            saving = false
        }
    }
}

/// A short text to write about something quoted: a comment on a block.
struct ComposeSheet: View {
    let title: LocalizedStringKey
    let quote: String
    let action: LocalizedStringKey
    let submit: (String) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                if !quote.isEmpty { QuoteView(text: quote) }
                TextEditor(text: $text).focused($focused).scrollContentBackground(.hidden)
                    .padding(8).background(Theme.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))
                if let error { Text(error).font(.ui(.footnote)).foregroundStyle(Theme.red) }
            }
            .padding(16)
            .background(Theme.paper.ignoresSafeArea())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button(action) {
                            busy = true
                            Task {
                                do { try await submit(text.trimmingCharacters(in: .whitespacesAndNewlines)); dismiss() } catch { self.error = error.localizedDescription }
                                busy = false
                            }
                        }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
    }
}

/// What a comment or a question is about, quoted from the paper.
struct QuoteView: View {
    let text: String
    var lines = 3

    var body: some View {
        Text(text.replacingOccurrences(of: "\n", with: " "))
            .font(.ui(.subheadline)).lineSpacing(3).foregroundStyle(Theme.ink2).lineLimit(lines)
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Capsule().fill(Theme.amber).frame(width: 3) }
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct SuggestionSheet: View {
    let target: EditTarget
    let store: PaperStore
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var reason = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                QuoteView(text: target.original)
                TextEditor(text: $draft).scrollContentBackground(.hidden).card()
                TextField("Reason (optional)", text: $reason, axis: .vertical).lineLimit(1...3).textFieldStyle(.roundedBorder)
            }
            .padding().background(Theme.paper)
            .navigationTitle("Suggest").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Submit for review") {
                        busy = true
                        Task {
                            defer { busy = false }
                            do {
                                let range = NSRange(location: target.start, length: target.end - target.start)
                                let proposed = (target.base as NSString).replacingCharacters(in: range, with: draft)
                                try await store.api.raw("POST", "/api/projects/\(store.projectId)/proposals",
                                    json: ["fileId": target.fileId, "base": target.base, "proposed": proposed, "rationale": reason])
                                await store.loadProposals()
                                store.selected = nil
                                dismiss()
                            } catch { self.error = error.localizedDescription }
                        }
                    }.disabled(draft == target.original || busy)
                }
            }
            .disabled(busy).interactiveDismissDisabled(busy)
            .onAppear { draft = target.original }
            .errorAlert($error)
        }
    }
}
