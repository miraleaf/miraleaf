import SwiftUI

/// Edits proposed to the paper (by the agent, by people in suggesting mode): the client's Review panel.
struct ReviewPanel: View {
    @Bindable var store: PaperStore
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 12) {
                if store.pending.isEmpty { PanelEmpty(title: "No proposals", icon: "review") }
                ForEach(store.pending) { proposal in ProposalCard(proposal: proposal, store: store, error: $error) }
            }
            .padding(16)
        }
        .errorAlert($error)
    }
}

/// The open comment threads: the client's Comments panel.
struct CommentsPanel: View {
    @Bindable var store: PaperStore
    @State private var error: String?

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 12) {
                if store.openThreads.isEmpty { PanelEmpty(title: "No open comments", icon: "comments") }
                ForEach(store.openThreads) { thread in ThreadCard(thread: thread, store: store, error: $error) }
            }
            .padding(16)
        }
        .errorAlert($error)
    }
}

/// A panel with nothing in it.
struct PanelEmpty: View {
    let title: LocalizedStringKey
    let icon: String

    var body: some View {
        VStack(spacing: 10) {
            ClientIcon(icon, size: 26).foregroundStyle(Color.accentColor)
                .frame(width: 58, height: 58).background(Theme.leafSoft, in: Circle())
            Text(title).font(.ui(.headline)).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity).padding(.top, 36)
    }
}

struct ThreadCard: View {
    let thread: CommentThread
    let store: PaperStore
    @Binding var error: String?
    @State private var reply = ""
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let quote = thread.quote, !quote.isEmpty { QuoteView(text: quote, lines: 2) }
            entry(author: thread.byAgent == true ? (thread.agentLabel ?? "AI") : (thread.authorName ?? ""), agent: thread.byAgent == true, created: thread.created, content: thread.content)
            ForEach(thread.replies) { item in
                Divider()
                entry(author: item.byAgent == true ? (item.agentLabel ?? "AI") : (item.authorName ?? ""), agent: item.byAgent == true, created: item.created, content: item.content)
            }
            HStack(spacing: 8) {
                TextField("Reply", text: $reply, axis: .vertical).lineLimit(1...4)
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .background(Theme.paper2, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                if !reply.trimmingCharacters(in: .whitespaces).isEmpty {
                    Button { run { try await store.reply(thread, content: reply); reply = "" } } label: { Image(systemName: "arrow.up.circle.fill").font(.ui(.title2)) }
                }
            }
            HStack(spacing: 10) {
                if store.canEdit {
                    Button { run { try await store.askAgent(about: thread) } } label: { Label { Text("Ask AI") } icon: { ClientIcon("agent", size: 14) } }
                }
                Spacer()
                Button { run { try await store.resolve(thread, true) } } label: { Label("Resolve", systemImage: "checkmark") }
            }
            .font(.ui(.footnote, .medium)).buttonStyle(.client).controlSize(.small).disabled(busy)
        }
        .card()
    }

    private func entry(author: String, agent: Bool, created: String?, content: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                if agent { ClientIcon("agent", size: 13).foregroundStyle(Color.accentColor) }
                Text(author).font(.ui(.footnote, .semibold)).foregroundStyle(Theme.ink)
                Text(Dates.ago(created)).font(.ui(.caption)).foregroundStyle(Theme.ink3)
            }
            if agent { AIReply(content, size: 15).foregroundStyle(Theme.ink) }
            else { Text(content).font(.ui(.subheadline)).foregroundStyle(Theme.ink).textSelection(.enabled) }
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do { try await work() } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

struct ProposalCard: View {
    let proposal: Proposal
    let store: PaperStore
    @Binding var error: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                if proposal.source == "agent" { ClientIcon("agent", size: 13).foregroundStyle(Color.accentColor) }
                Text(proposal.source == "agent" ? (proposal.agentLabel ?? "AI") : (proposal.authorName ?? "")).font(.ui(.footnote, .semibold))
                Text(Dates.ago(proposal.created)).font(.ui(.caption)).foregroundStyle(Theme.ink3)
                Spacer()
                Text(proposal.path).font(.system(size: 11, design: .monospaced)).foregroundStyle(Theme.ink3).lineLimit(1).truncationMode(.head)
            }
            if let rationale = proposal.rationale, !rationale.isEmpty {
                if proposal.source == "agent" { AIReply(rationale, size: 15).foregroundStyle(Theme.ink2) }
                else { Text(rationale).font(.ui(.subheadline)).foregroundStyle(Theme.ink2) }
            }
            ForEach(Array(proposal.hunks.enumerated()), id: \.offset) { _, hunk in
                VStack(alignment: .leading, spacing: 4) {
                    if !hunk.removed.isEmpty {
                        Text(hunk.removed.joined(separator: " ")).strikethrough().foregroundStyle(Theme.red)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(8).background(Theme.redSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    if !hunk.added.isEmpty {
                        Text(hunk.added.joined(separator: " ")).foregroundStyle(Theme.green)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(8).background(Theme.greenSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
                .font(.system(size: 13, design: .monospaced))
            }
            if store.canEdit {
                HStack(spacing: 10) {
                    Button(role: .destructive) { decide(false) } label: { Label("Reject", systemImage: "xmark").frame(maxWidth: .infinity) }.buttonStyle(.client)
                    Button { decide(true) } label: { Label("Accept", systemImage: "checkmark").frame(maxWidth: .infinity) }.buttonStyle(AcceptButtonStyle())
                }
                .font(.ui(.subheadline, .medium)).disabled(busy)
            }
        }
        .card()
    }

    private func decide(_ accept: Bool) {
        busy = true
        Task {
            do { try await store.decide(proposal, accept: accept) } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// The client's accept button: green, as on its proposal cards.
struct AcceptButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.ui(.subheadline, .medium))
            .padding(.horizontal, 14).padding(.vertical, 9)
            .foregroundStyle(Theme.green)
            .background(Theme.greenSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.green.opacity(0.35), lineWidth: 1))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
