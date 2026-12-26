import SwiftUI

struct FeedManager: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var feeds: [JSON] = []
    @State private var loaded = false
    @State private var settings: JSON = .null
    @State private var busy = false
    @State private var edit: JSON?
    @State private var deleting: JSON?
    @State private var error: String?
    let select: (String) -> Void

    var body: some View {
        NavigationStack {
            List {
                Button { edit = .null } label: {
                    Label("New subscription", systemImage: "plus.circle.fill").font(.ui(.headline))
                }
                NavigationLink { FollowSubscription() } label: { Label("Follow a subscription", systemImage: "link") }
                if !loaded { ProgressView() }
                ForEach(feeds, id: \.id) { row in
                    Section {
                        Button {
                            select(row.id.text)
                            dismiss()
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                HStack(spacing: 10) {
                                    SymbolTile(icon: row.following.exists ? "person.2" : "dot.radiowaves.left.and.right",
                                               color: row.config.enabled.bool ? Theme.teal : Theme.violet, size: 32)
                                    Text(row.config.name.text).font(.ui(.headline)).foregroundStyle(Theme.ink)
                                }.padding(.bottom, 3)
                                Text(row.config.query.text).font(.ui(.subheadline)).foregroundStyle(Theme.ink2).lineLimit(2)
                                HStack {
                                    Text("Unread")
                                    Text(row.unread.text)
                                    Spacer()
                                    if row.running.bool { ProgressView(); Text("Scanning") }
                                    else if row.following.exists { Text("Following") }
                                    else if let next = row.next.number, next > 0 {
                                        Text(Date(timeIntervalSince1970: next / 1000), format: .dateTime.month().day().hour().minute())
                                    } else { Text("Paused") }
                                }.font(.ui(.footnote, .medium)).padding(.top, 5)
                            }
                        }
                        NavigationLink { IssueHistory(feed: row) } label: { Label("Past issues", systemImage: "calendar") }
                        if !row.following.exists { NavigationLink { SubscriptionSharing(feed: row) } label: { Label("Subscription sharing", systemImage: "person.2") } }
                        HStack(spacing: 15) {
                            if !row.following.exists {
                                Button("Edit") { edit = row }.disabled(row.running.bool)
                                Button(row.config.enabled.bool ? "Pause" : "Resume subscription") {
                                    var plan = FeedPlan(row.config)
                                    plan.values["enabled"] = !row.config.enabled.bool
                                    change { _ = try await plan.save(session.api, id: row.id.text, updated: row.updated) }
                                }.disabled(row.running.bool)
                                Button("Run now") {
                                    change { try await session.api.raw("POST", "/api/subscriptions/\(row.id.text)/run", json: [String: String]()) }
                                }.disabled(row.running.bool)
                            }
                            Spacer()
                            Button("Delete", systemImage: "trash", role: .destructive) { deleting = row }
                                .labelStyle(.iconOnly).disabled(row.running.bool)
                        }.buttonStyle(.borderless)
                    }
                }
            }
            .workspaceList()
            .task(id: session.events.subscriptions) { await reload() }
            .disabled(busy)
            .navigationTitle("Manage subscriptions").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .refreshable { await reload() }
            .task(id: feeds.contains { $0.running.bool }) {
                while feeds.contains(where: { $0.running.bool }) && !Task.isCancelled {
                    do { try await Task.sleep(for: .seconds(5)) } catch { return }
                    if !busy { await reload() }
                }
            }
            .sheet(isPresented: Binding(get: { edit != nil }, set: { if !$0 { edit = nil } }), onDismiss: {
                Task { await reload() }
            }) {
                if let edit { FeedEditor(row: edit, settings: settings) { _, failure in
                    if let failure { error = failure }
                } }
            }
            .confirmationDialog("Delete subscription and its issues?", isPresented: Binding(get: { deleting != nil },
                set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { row in
                Button("Delete", role: .destructive) {
                    change { try await session.api.raw("DELETE", "/api/subscriptions/\(row.id.text)") }
                }
            } message: { row in Text(row.config.name.text) }
            .errorAlert($error)
        }
    }

    private func change(_ operation: @escaping () async throws -> Void) {
        busy = true
        Task {
            defer { busy = false }
            do { try await operation(); await reload() } catch { self.error = error.localizedDescription }
        }
    }

    private func reload() async {
        do {
            let response: JSON = try await session.api.get("/api/subscriptions")
            settings = response
            feeds = response.feeds.list
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        loaded = true
    }
}

struct FeedEditor: View {
    let settings: JSON
    let inline: Bool
    let onDraft: (Bool) -> Void
    let saved: (String, String?) -> Void
    struct Turn: Identifiable {
        let id = UUID()
        let message: String
        let reply: String
        let question: Bool
        let previous: FeedPlan
    }
    let row: JSON
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var plan: FeedPlan
    @State private var visibility: String
    @State private var message = ""
    @State private var turns: [Turn] = []
    @State private var advanced = false
    @FocusState private var typing: Bool
    @State private var error: String?
    @State private var busy = false

    init(row: JSON, settings: JSON, inline: Bool = false, onDraft: @escaping (Bool) -> Void = { _ in },
         saved: @escaping (String, String?) -> Void) {
        self.row = row
        self.settings = settings
        self.inline = inline
        self.onDraft = onDraft
        self.saved = saved
        _plan = State(initialValue: FeedPlan(row.config))
        _visibility = State(initialValue: Self.visibilityOf(row))
    }

    private static func visibilityOf(_ row: JSON) -> String {
        if row.config.visibility.text == "public" { return "public" }
        return row.publishing.bool ? "link" : "private"
    }

    private func field<T>(_ key: String, _ fallback: T) -> Binding<T> {
        Binding(get: { plan.values[key] as? T ?? fallback }, set: { plan.values[key] = $0 })
    }

    private var clock: Binding<Date> {
        Binding(get: {
            let parts = (plan.values["time"] as? String ?? "09:30").split(separator: ":").compactMap { Int($0) }
            return Calendar.current.date(bySettingHour: parts.first ?? 9, minute: parts.last ?? 30, second: 0, of: .now) ?? .now
        }, set: { time in
            let c = Calendar.current.dateComponents([.hour, .minute], from: time)
            plan.values["time"] = String(format: "%02d:%02d", c.hour ?? 9, c.minute ?? 30)
        })
    }

    private var hasPlan: Bool { row.exists || turns.contains { !$0.question } }
    private var needsAnswer: Bool { turns.last?.question == true }
    private var ready: Bool {
        hasPlan && !busy && plan.canConfirm(message: message, question: needsAnswer, ai: settings.ai.bool, existing: row.config.semantic.bool)
    }

    var body: some View {
        if inline { planner }
        else {
            NavigationStack {
                planner
                    .navigationTitle(row.exists ? "Edit subscription" : "New subscription")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                    }
            }.interactiveDismissDisabled(busy)
        }
    }

    private var planner: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if turns.isEmpty && !hasPlan {
                        VStack(spacing: 12) {
                            SymbolTile(icon: "dot.radiowaves.left.and.right", size: 58)
                            Text("What would you like to follow?").font(.ui(.title2, .bold)).foregroundStyle(Theme.ink)
                            Text(settings.ai.bool ? "Tell the agent what interests you. Review the schedule and refine it before confirming." :
                                    "Describe a topic, review the schedule and refine it in chat.")
                                .font(.ui(.callout)).lineSpacing(3).foregroundStyle(Theme.ink2)
                        }
                        .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.top, 22)
                    }
                    ForEach(turns) { turn in
                        VStack(alignment: .leading, spacing: 12) {
                            Text(turn.message).padding(12).foregroundStyle(.white)
                                .background(Theme.primary, in: RoundedRectangle(cornerRadius: 16))
                                .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 24)
                            Label { AIReply(turn.reply) } icon: {
                                Image(systemName: turn.question ? "questionmark.bubble" : "text.bubble")
                            }.foregroundStyle(Theme.ink2)
                        }.id(turn.id)
                    }
                    if hasPlan && !needsAnswer { summary }
                    if !turns.isEmpty {
                        Button("Undo last change", systemImage: "arrow.uturn.backward") {
                            guard let turn = turns.popLast() else { return }
                            plan = turn.previous
                        }.font(.ui(.subheadline, .medium))
                    }
                    if !hasPlan && turns.isEmpty {
                        composer
                        Button("Set up manually", systemImage: "slider.horizontal.3") { advanced = true }
                            .font(.ui(.subheadline, .medium))
                    }
                }
                .padding(18).frame(maxWidth: 690).frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: turns.last?.id) { _, id in
                if let id { withAnimation { proxy.scrollTo(id, anchor: .top) } }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if hasPlan || !turns.isEmpty { composer.padding(12).frame(maxWidth: 690).background(.bar) }
        }
        .background(Theme.paper).disabled(busy)
        .onChange(of: !message.isEmpty || !turns.isEmpty || advanced) { _, dirty in onDraft(dirty) }
        .sheet(isPresented: $advanced) { details }
        .errorAlert($error)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField(hasPlan || !turns.isEmpty ? "Describe a change or answer the question" : "I want to follow research on world models",
                      text: $message, axis: .vertical)
                .focused($typing).lineLimit(hasPlan ? 1...4 : 2...6).font(.ui(.body)).lineSpacing(3)
            HStack {
                if busy { ProgressView() }
                Spacer()
                Button(hasPlan || !turns.isEmpty ? "Send" : "Propose plan", systemImage: "arrow.up.circle.fill", action: adjust)
                    .buttonStyle(.clientPrimary).disabled(message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || message.utf16.count > 40000)
            }
        }.card()
    }

    private var summary: some View {
        let day = field("weekday", -2).wrappedValue
        let frequency = day == -2 ? String(localized: "Weekdays") : day == -1 ? String(localized: "Every day") : Calendar.current.weekdaySymbols[min(6, max(0, day))]
        let clock = field("time", "").wrappedValue
        let zone = field("timeZone", "").wrappedValue
        let now = Date.now.timeIntervalSince1970 * 1000
        let rate = visibility == "public" ? (settings.publicTokenRate.number ?? 1) : 1
        let info = try? ResearchCore.call("planOverview", [plan.values, now, settings.outputWeight.number ?? 4, row.latest.exists, rate])
        return VStack(alignment: .leading, spacing: 12) {
            Label("Subscription plan", systemImage: "calendar.badge.clock").font(.ui(.footnote, .semibold)).foregroundStyle(Color.accentColor)
            let name = plan.values["name"] as? String ?? ""
            Text(name).font(.ui(.title3, .bold)).foregroundStyle(Theme.ink)
            let focus = field("focus", "").wrappedValue
            let description = focus.isEmpty ? field("query", "").wrappedValue : focus
            if description != name { Text(description).lineLimit(5).foregroundStyle(Theme.ink2) }
            Divider()
            Label(frequency + " · " + clock + " · " + zone, systemImage: "clock")
            Label(info?.sources.displayValue ?? plan.sources.joined(separator: ", "), systemImage: "books.vertical")
            LabeledContent("Papers per issue", value: String(field("limit", 10).wrappedValue))
            if let next = info?.next.number {
                LabeledContent("Next scheduled scan", value: Date(timeIntervalSince1970: next / 1000).formatted(date: .abbreviated, time: .shortened))
            } else if !field("enabled", true).wrappedValue { Text("Paused").foregroundStyle(Theme.amber) }
            Picker("Visibility", selection: $visibility) {
                Text("Private").tag("private")
                Text("Public").tag("public")
                if Self.visibilityOf(row) == "link" { Text("Link only").tag("link") }
            }.pickerStyle(.segmented).accessibilityLabel(Text("Visibility"))
            if visibility == "public" {
                Text("Anyone can preview and follow this topic from the subscription directory.")
                    .font(.ui(.footnote)).foregroundStyle(Theme.ink2)
            }
            if rate < 1 {
                Text("Publishing this subscription saves \(Int(((1 - rate) * 100).rounded()))% of the tokens used to generate issues.")
                    .font(.ui(.footnote, .semibold)).foregroundStyle(Theme.primary)
            }
            if visibility == "private" && row.publishing.bool {
                Text("The share link will close and followers will stop receiving new papers.")
                    .font(.ui(.footnote)).foregroundStyle(Theme.ink2)
            }
            if let amounts = info?.tokens.list.compactMap(\.int), amounts.count == 2, amounts[1] > 0 {
                LabeledContent("Estimated tokens", value: amounts.map { $0.formatted() }.joined(separator: "–"))
            }
            Button("Plan details", systemImage: "slider.horizontal.3") { advanced = true }
            Divider()
            if field("semantic", false).wrappedValue && !settings.ai.bool && !row.config.semantic.bool {
                Text("Semantic matching requires a configured model.").foregroundStyle(Theme.amber)
            }
            Text(row.exists ? "Applies to future scans" : "First scan on confirmation").font(.ui(.footnote)).foregroundStyle(Theme.ink2)
            Button(action: save) {
                Text(row.exists ? "Confirm changes" : "Confirm subscription").frame(maxWidth: .infinity)
            }.buttonStyle(.clientPrimary).disabled(!ready)
        }.font(.ui(.subheadline)).card(padding: 16)
    }

    private var details: some View {
        NavigationStack {
            Form {
                Section("Research topic") {
                    TextField("Subscription name", text: field("name", ""))
                    TextField("Search phrases, separated by commas", text: field("query", ""), axis: .vertical)
                    TextField("Reading focus", text: field("focus", ""), axis: .vertical)
                    DisclosureGroup("Search filters") {
                        TextField("Required terms", text: field("must", ""), axis: .vertical)
                        TextField("Preferred terms", text: field("prefer", ""), axis: .vertical)
                        TextField("Exclude", text: field("exclude", ""), axis: .vertical)
                    }
                }
                Section("Sources") {
                    ForEach(ResearchCore.sources, id: \.0) { key, title in
                        Toggle(title, isOn: Binding(get: { plan.sources.contains(key) }, set: { enabled in
                            plan.values["sources"] = plan.sources.filter { $0 != key } + (enabled ? [key] : [])
                        }))
                    }
                }
                schedule
                preferences
            }
            .workspaceForm()
            .navigationTitle("Plan details").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if !hasPlan {
                            turns.append(Turn(message: String(localized: "Set up manually"), reply: String(localized: "Review the details below."), question: false, previous: FeedPlan()))
                        }
                        advanced = false
                    }.disabled(!hasPlan && !plan.canConfirm(message: "", question: false, ai: settings.ai.bool, existing: false))
                }
            }
        }
    }

    private var schedule: some View {
        Section("Schedule") {
            Toggle("Scheduled searches", isOn: field("enabled", true))
            Picker("Frequency", selection: field("weekday", -2)) {
                Text("Weekdays").tag(-2)
                Text("Every day").tag(-1)
                ForEach(0..<7, id: \.self) { i in Text(Calendar.current.weekdaySymbols[i]).tag(i) }
            }
            DatePicker("Time", selection: clock, displayedComponents: .hourAndMinute)
            Picker("Time zone", selection: field("timeZone", "UTC")) {
                let zone = field("timeZone", "UTC").wrappedValue
                ForEach(Set(TimeZone.knownTimeZoneIdentifiers + [zone, "UTC"]).sorted(), id: \.self) { Text($0).tag($0) }
            }
            count("days", "Lookback days", 1...90, 7)
            count("limit", "Papers per issue", 1...20, 10)
        }
    }

    private var preferences: some View {
        Section("Reading preferences") {
            Picker("Language", selection: field("lang", "en")) {
                Text("中文").tag("zh")
                Text("English").tag("en")
            }
            Toggle("External arXiv agent", isOn: Binding(get: { field("external", false).wrappedValue }, set: { enabled in
                plan.values["external"] = enabled
                if enabled {
                    plan.values["ai"] = false
                    plan.values["semantic"] = false
                    if !plan.sources.contains("arxiv") { plan.values["sources"] = plan.sources + ["arxiv"] }
                }
            }))
            if !field("external", false).wrappedValue {
                Toggle("AI summaries", isOn: field("ai", false))
                Toggle("Semantic matching", isOn: field("semantic", false))
            }
            DisclosureGroup("Advanced") {
                Picker("Search window", selection: field("mode", "auto")) {
                    Text("Automatic").tag("auto")
                    Text("Recent only").tag("recent")
                }
                count("months", "Review months", 1...12, 3)
                count("firstLimit", "First issue size", 1...60, field("limit", 10).wrappedValue)
                Toggle("Extend when short", isOn: field("extend", true))
                Toggle("Prioritize reviews", isOn: field("surveyFirst", false))
                Toggle("Double search window", isOn: field("doubleWindow", false))
                if field("semantic", false).wrappedValue, plan.values["research"] is [String: Any] {
                    Picker("Papers screened per scan", selection: field("candidateLimit", 60)) {
                        ForEach([15, 30, 60], id: \.self) { Text(String($0)).tag($0) }
                    }
                    let checks = (try? ResearchCore.call("researchChecks", [plan.values]))?.list ?? []
                    ForEach(checks, id: \.key.text) { check in
                        let key = check.key.text
                        Toggle(checkLabel(key), isOn: Binding(get: { check.enabled.bool }, set: { enabled in
                            var values = plan.values["checks"] as? [String: Any] ?? [:]
                            values[key] = enabled
                            plan.values["checks"] = values
                        }))
                    }
                }
            }
        }
    }

    private func checkLabel(_ key: String) -> LocalizedStringKey {
        switch key {
        case "facts": "Check evidence"
        case "people": "Check author profiles"
        case "company": "Check affiliations"
        case "venue": "Check publication venues"
        case "repository": "Check code repositories"
        default: LocalizedStringKey(key)
        }
    }

    private func count(_ key: String, _ label: LocalizedStringKey, _ range: ClosedRange<Int>, _ fallback: Int) -> some View {
        let value = field(key, fallback)
        return Stepper(value: value, in: range) { HStack { Text(label); Spacer(); Text(String(value.wrappedValue)) } }
    }

    private func adjust() {
        busy = true
        typing = false
        Task {
            defer { busy = false }
            do {
                let history = turns.suffix(6).map { ["message": $0.message, "reply": $0.reply] }
                let result = try await plan.adjust(session.api, request: message, history: history)
                let reply = result.question.exists ? result.question.text : result.reply.text
                guard result.draft.exists else { throw APIError(status: 0, message: String(localized: "Could not load subscription settings")) }
                turns.append(Turn(message: message, reply: reply.isEmpty ? String(localized: "Review the details below.") : reply,
                                  question: result.question.exists, previous: plan))
                plan = FeedPlan(result.draft)
                message = ""
                typing = result.question.exists
            } catch { self.error = error.localizedDescription }
        }
    }

    private func save() {
        guard ready else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                var proposed = plan
                if !row.exists || visibility != Self.visibilityOf(row) { proposed.values["visibility"] = visibility }
                let result = try await proposed.save(session.api, id: row.exists ? row.id.text : nil, updated: row.updated)
                var failure: String?
                if result.runNow {
                    do { try await session.api.raw("POST", "/api/subscriptions/\(result.id)/run", json: [String: String]()) }
                    catch { failure = String(localized: "Subscription saved. First scan failed.") + " " + error.localizedDescription }
                }
                if !inline { dismiss() }
                saved(result.id, failure)
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct IssueHistory: View {
    let feed: JSON
    @Environment(Session.self) private var session
    @State private var data: JSON?
    @State private var rows: [SubscriptionArticle] = []
    @State private var collections: [LibraryCollection] = []
    @State private var reading: PaperDestination?
    @State private var run = ""
    @State private var error: String?

    var body: some View {
        List {
            if let data {
                if data.runs.list.isEmpty { ContentUnavailableView("No issues yet", systemImage: "tray") }
                else {
                    Picker("Issue", selection: $run) {
                        ForEach(data.runs.list, id: \.id) { item in
                            Text(Date(timeIntervalSince1970: (item.started.number ?? 0) / 1000), format: .dateTime.year().month().day().hour().minute().second()).tag(item.id.text)
                        }
                    }
                    if !data.summary.overview.text.isEmpty { AIReply(data.summary.overview.text) }
                    if !data.summary.error.text.isEmpty { Text(data.summary.error.text).foregroundStyle(Theme.amber) }
                    if data.articles.list.isEmpty { Text("No articles") }
                    ForEach(rows) { article in
                        Section {
                            SubscriptionPaper(entry: article, topic: feed.config.name.text, collections: collections, open: { reading = $0 }) { updated in
                                if let i = rows.firstIndex(where: { $0.id == updated.id }) { rows[i] = updated }
                            }
                            .listRowInsets(EdgeInsets()).listRowBackground(Theme.card)
                        }
                    }
                }
            } else { ProgressView() }
        }
        .workspaceList()
        .navigationTitle("Past issues")
        .sheet(item: $reading) { PaperBrowser(url: $0.url).ignoresSafeArea() }
        .task(id: "\(run)/\(session.events.subscriptions)/\(session.events.library)") {
            do {
                let page: JSON = try await session.api.get("/api/subscriptions/\(feed.id.text)" + (run.isEmpty ? "" : "?run=" + run))
                guard !Task.isCancelled else { return }
                rows = try SubscriptionArticle.page(page, feed: feed.id.text)
                data = page
                run = page.run.text
                let home: LibraryHome = try await session.api.get("/api/library")
                collections = home.collections
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
        .errorAlert($error)
    }
}

struct ArticleReading: View {
    let reading: JSON
    private let fields: [(String, LocalizedStringKey)] = [("reason", "Relevance"), ("method", "Method"), ("results", "Results"),
                                                         ("limits", "Limitations"), ("resources", "Resources"), ("evidence", "Evidence")]
    var body: some View {
        if reading.exists {
            DisclosureGroup("Reading notes") {
                ForEach(fields, id: \.0) { key, label in
                    if !reading[key].text.isEmpty {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(label).font(.ui(.caption, .semibold)).foregroundStyle(Theme.ink2)
                            if key == "evidence" { Text(reading[key].text).font(.ui(.subheadline)).textSelection(.enabled) }
                            else { AIReply(reading[key].text, size: 15) }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
                    }
                }
            }
        }
    }
}
