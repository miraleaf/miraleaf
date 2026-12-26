import SwiftUI

/// The keyboard owns the controls, leaving no permanent strip above the page. Inserts go through
/// UITextView and the usual composition/diff path, so no saved raw offset is written to a live file.
@MainActor @Observable
final class WritingTools {
    enum PickerKind: String, Identifiable {
        case cite, figure
        var id: String { rawValue }
    }
    var picker: PickerKind?
    weak var editor: UITextView?
    var done: (() -> Void)?

    func bar(for view: UITextView) -> UIView {
        editor = view
        let bar = UIInputView(frame: CGRect(x: 0, y: 0, width: 360, height: 44), inputViewStyle: .keyboard)
        bar.tintColor = UIColor(Color.accentColor)
        let scroll = UIScrollView()
        scroll.showsHorizontalScrollIndicator = false
        let stack = UIStackView()
        stack.alignment = .center
        let close = UIButton(type: .system, primaryAction: UIAction(title: String(localized: "Done")) { [weak self] _ in
            self?.editor?.resignFirstResponder()
            self?.done?()
        })
        close.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        for subview in [scroll, close] { bar.addSubview(subview); subview.translatesAutoresizingMaskIntoConstraints = false }
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.leftAnchor.constraint(equalTo: bar.leftAnchor, constant: 4), scroll.rightAnchor.constraint(equalTo: close.leftAnchor),
            scroll.topAnchor.constraint(equalTo: bar.topAnchor), scroll.bottomAnchor.constraint(equalTo: bar.bottomAnchor),
            close.rightAnchor.constraint(equalTo: bar.rightAnchor, constant: -6), close.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            close.widthAnchor.constraint(greaterThanOrEqualToConstant: 58), close.heightAnchor.constraint(equalToConstant: 44),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            stack.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor)
        ])
        func button(_ label: String, icon: String? = nil, action: @escaping () -> Void) {
            let item = UIButton(type: .system, primaryAction: UIAction(title: icon == nil ? label : "", image: icon.flatMap(UIImage.init(systemName:))) { _ in action() })
            item.accessibilityLabel = label
            item.titleLabel?.font = .monospacedSystemFont(ofSize: 18, weight: .medium)
            item.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            item.heightAnchor.constraint(equalToConstant: 44).isActive = true
            stack.addArrangedSubview(item)
        }
        button(String(localized: "Cite"), icon: "books.vertical") { [weak self] in self?.open(.cite) }
        button("\\") { [weak self] in self?.insert("\\") }
        button("{ }") { [weak self] in self?.insert("{", end: "}") }
        button("$") { [weak self] in self?.insert("$", end: "$") }
        button(String(localized: "Bold"), icon: "bold") { [weak self] in self?.insert("\\textbf{", end: "}") }
        button(String(localized: "Italic"), icon: "italic") { [weak self] in self?.insert("\\emph{", end: "}") }
        button(String(localized: "Figure"), icon: "photo") { [weak self] in self?.open(.figure) }
        for key in ["_", "^", "&", "%", "#", "~"] { button(key) { [weak self] in self?.insert(key) } }
        return bar
    }

    func open(_ kind: PickerKind) {
        editor?.resignFirstResponder()
        picker = kind
    }

    @discardableResult func insert(_ text: String, end: String? = nil) -> Bool {
        guard let view = editor, view.window != nil, view.isEditable, view.markedTextRange == nil,
              let range = view.selectedTextRange, let delegate = view.delegate as? LiveTextView.Coordinator,
              delegate.known.isEqual(to: view.text), delegate.parent.text == view.text else { return false }
        let selected = view.selectedRange
        let selection = end == nil ? "" : (view.text(in: range) ?? "")
        view.replace(range, withText: text + selection + (end ?? ""))
        // UIKit does not always report a programmatic replace to the delegate.
        delegate.textViewDidChange(view)
        let offset = selected.location + text.utf16.count + selection.utf16.count
        view.selectedRange = NSRange(location: min(offset, view.textStorage.length), length: 0)
        return true
    }
}

struct InsertSheet: View {
    let kind: WritingTools.PickerKind
    let store: PaperStore
    let tools: WritingTools
    @Environment(\.dismiss) private var dismiss
    @State private var library = LibraryStore()
    @State private var entries: [JSON] = []
    @State private var search = ""
    @State private var busy = false
    @State private var error: String?
    @State private var chosen: LibraryItem?

    var body: some View {
        NavigationStack {
            List {
                switch kind {
                case .cite: citations
                case .figure:
                    Section("Requires graphicx") {
                        ForEach((store.detail?.files ?? []).filter { ($0.type.hasPrefix("image/") || $0.type == "application/pdf") && matches($0.path) }) { file in
                            Button(file.path) { put("\\includegraphics[width=\\linewidth]{\(file.path)}") }
                                .disabled(file.path.contains(where: { "%{}#\\".contains($0) }))
                        }
                    }
                }
            }
            .workspaceList()
            .searchable(text: $search)
            .navigationTitle(kind == .cite ? "Cite" : "Figure")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                if busy { ToolbarItem(placement: .primaryAction) { ProgressView() } }
            }
            .disabled(busy).interactiveDismissDisabled(busy)
            .task {
                guard kind == .cite else { return }
                do {
                    let bib: JSON = try await store.api.get("/api/projects/\(store.projectId)/bibliography")
                    entries = bib.entries.list
                } catch { self.error = error.localizedDescription }
                await library.load(store.api)
                if let problem = library.error { error = problem }
            }
            .confirmationDialog("Add to the project bibliography and cite?", isPresented: Binding(get: { chosen != nil }, set: { if !$0 { chosen = nil } }), titleVisibility: .visible, presenting: chosen) { item in
                Button("Add and cite") {
                    busy = true
                    Task {
                        defer { busy = false }
                        do {
                            let key = try await store.api.importReference(project: store.projectId, item: item.id)
                            put("\\cite{\(key)}")
                        } catch { self.error = error.localizedDescription }
                    }
                }
            }
            .errorAlert($error)
        }
    }

    @ViewBuilder private var citations: some View {
        Section("Project") {
            ForEach(entries.filter { matches($0.title.text + " " + $0.key.text) }, id: \.self) { entry in
                Button { put("\\cite{\(entry.key.text)}") } label: {
                    VStack(alignment: .leading) { Text(entry.title.text); Text(entry.key.text).font(.caption).foregroundStyle(.secondary) }
                }
            }
        }
        Section("Library") {
            if library.collections.count > 1 {
                Picker("Collection", selection: Binding(get: { library.selected }, set: { id in
                    library.selected = id
                    Task { await library.load(store.api) }
                })) {
                    ForEach(library.collections) { collection in
                        Text(collection.personal ? String(localized: "My library") : collection.name).tag(Optional(collection.id))
                    }
                }
            }
            ForEach(library.items.filter { $0.kind != "concept" && matches($0.title + " " + $0.byline) }) { item in
                Button { chosen = item } label: { ItemRow(item: item) }
            }
        }
    }

    private func matches(_ value: String) -> Bool { search.isEmpty || value.localizedCaseInsensitiveContains(search) }

    private func put(_ text: String) {
        if tools.insert(text) { dismiss() }
        else { error = String(localized: "The editor changed. Return to the text and try again.") }
    }
}

extension View {
    func insertTools(_ tools: WritingTools, store: PaperStore) -> some View {
        @Bindable var writing = tools
        return sheet(item: $writing.picker, onDismiss: { tools.editor?.becomeFirstResponder() }) { kind in
            InsertSheet(kind: kind, store: store, tools: tools)
        }
    }
}
