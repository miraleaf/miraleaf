import SwiftUI

/// The project's agent: the conversation, what it did (its tool calls), and a box to ask. Its edits
/// arrive as proposals to accept or reject. Where the server has no model, a message waits for the
/// person's own agent (Claude Code, Codex) to take it.
struct AgentPanel: View {
    @Bindable var store: PaperStore
    @State private var draft = ""
    @State private var sending = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    // Who answers: the server's model, or (without one) one's own agent taking the requests.
                    Chip(text: store.agentReady ? (store.agentModel ?? "AI") : String(localized: "Your agent"), tint: .accentColor)
                    if store.messages.isEmpty && store.requests.isEmpty {
                        VStack(spacing: 10) {
                            ClientIcon("agent", size: 34).foregroundStyle(Color.accentColor)
                            Text("Ask about the paper").font(.ui(.subheadline)).foregroundStyle(Theme.ink3)
                        }
                        .frame(maxWidth: .infinity).padding(.top, 30)
                    }
                    ForEach(store.messages) { message in MessageView(message: message).id(message.id) }
                    ForEach(store.requests) { request in
                        HStack(spacing: 8) {
                            Image(systemName: request.status == "taken" ? "bolt" : "clock").foregroundStyle(Theme.amber)
                            Text(request.shown ?? request.text ?? "").font(.ui(.subheadline)).foregroundStyle(Theme.ink2).lineLimit(3)
                            Spacer()
                            Button { Task { try? await store.withdraw(request) } } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.ink3) }
                        }
                        .card(padding: 10)
                    }
                    if store.agentBusy {
                        HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Working").font(.ui(.footnote)).foregroundStyle(Theme.ink3) }.id("busy")
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(16)
            }
            .onChange(of: store.messages.count) { withAnimation { proxy.scrollTo("end") } }
            .onChange(of: store.agentBusy) { withAnimation { proxy.scrollTo("end") } }
            .onAppear { proxy.scrollTo("end") }
        }
        .safeAreaInset(edge: .bottom) { composer }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button("Clear conversation", systemImage: "trash", role: .destructive) { Task { try? await store.resetAgent() } }
                } label: { Image(systemName: "ellipsis") }
            }
        }
        .errorAlert($error)
        .task { await store.loadAgent() }
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if let quote = store.agentQuote {
                HStack(alignment: .top) {
                    QuoteView(text: quote, lines: 2)
                    Button { Task { await store.clearAgentPoint() } } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.ink3) }
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Message", text: $draft, axis: .vertical)
                    .lineLimit(1...5).focused($focused)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))
                Button(action: send) {
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 32))
                }
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending || store.agentBusy || !store.canEdit)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(.bar)
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        sending = true
        Task {
            do { try await store.send(text); draft = "" } catch { self.error = error.localizedDescription }
            sending = false
        }
    }
}

struct MessageView: View {
    let message: AgentMessage

    var body: some View {
        switch message.role {
        case "user":
            Text(message.content.text ?? "")
                .font(.ui(.callout))
                .padding(.horizontal, 13).padding(.vertical, 8)
                .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 48)
        case "tool":
            HStack(spacing: 5) { ClientIcon("wrench", size: 12); Text(message.content.note ?? toolName(message.content.name ?? "")) }
                .font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Theme.ink3)
        case "error":
            Label(localized(serverMessage: message.content.text ?? ""), systemImage: "exclamationmark.circle").font(.ui(.footnote)).foregroundStyle(Theme.red)
        default:
            Text(markdown(message.content.text ?? ""))
                .font(.ui(.callout)).foregroundStyle(Theme.ink).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.trailing, 24)
        }
    }

    private func toolName(_ name: String) -> String {
        name.replacingOccurrences(of: "mcp__miraleaf__", with: "").replacingOccurrences(of: "_", with: " ")
    }

    private func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}
