import SwiftUI

/// The paper, drawn by the phone in the type of the client's Visual page: one column of blocks in reading order,
/// without pages. Pinch changes how large it is read (the text flows again at the new size); a tap picks a block
/// (edit, comment, ask the agent, look closely), a long press offers the same, a double tap edits it where it stands.
struct PaperFlowView: View {
    @Bindable var store: PaperStore
    var onComments: () -> Void
    var onAgent: () -> Void
    @Binding var jump: String?
    @Binding var chromeHidden: Bool
    @AppStorage("paper.scale") private var scale = 1.0
    @Environment(\.horizontalSizeClass) private var widthClass
    @State private var pinch: CGFloat = 1
    @State private var pinching = false
    @State private var showScale = false
    @State private var top: String?
    @State private var zoomed: FlowBlock?

    static let range: ClosedRange<Double> = 0.7...2.0

    var body: some View {
        // Read by every block as it draws itself; a size kept from before stays within what a pinch may reach.
        let scale = min(max(scale, Self.range.lowerBound), Self.range.upperBound)
        let _ = (Theme.paperScale = CGFloat(scale))
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(store.flow?.blocks ?? []) { block in
                        BlockView(block: block, store: store, scale: scale, onComments: onComments, onAgent: onAgent, onZoom: { zoomed = block })
                            .id(block.id)
                    }
                }
                .scrollTargetLayout()
                .padding(.horizontal, widthClass == .compact ? 18 : 32)
                .padding(.top, widthClass == .compact ? 14 : 32)
                .padding(.bottom, store.editing == nil ? 44 : 96)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
                .scaleEffect(pinching ? pinch : 1, anchor: .top)
            }
            .scrollPosition(id: $top, anchor: .top)
            .scrollDismissesKeyboard(.interactively)
            // The actions of a block picked low on the screen would stand behind the rail: brought into view.
            .onChange(of: store.selected) { _, picked in
                guard let picked else { return }
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: 150_000_000)
                    guard store.selected == picked else { return }
                    withAnimation(.snappy(duration: 0.2)) { proxy.scrollTo("\(picked)/actions") }
                }
            }
            .background {
                ZStack {
                    widthClass == .compact ? Theme.sheet : Theme.canvas
                    Theme.sheet.frame(maxWidth: 760)
                        .shadow(color: Theme.shadow.opacity(widthClass == .regular ? 0.07 : 0), radius: 9, y: 4)
                }
            }
            // The bars step aside while one reads on, and come back when one turns back.
            .onScrollGeometryChange(for: CGFloat.self, of: { $0.contentOffset.y + $0.contentInsets.top }) { old, new in
                guard store.editing == nil, !pinching else { return }
                if new > old + 6, new > 60, !chromeHidden { withAnimation(.snappy(duration: 0.22)) { chromeHidden = true } }
                else if (new < old - 6 || new < 20), chromeHidden { withAnimation(.snappy(duration: 0.22)) { chromeHidden = false } }
            }
            .simultaneousGesture(
                MagnifyGesture(minimumScaleDelta: 0.02)
                    .onChanged { value in
                        guard store.editing == nil else { return }
                        pinching = true
                        pinch = min(max(value.magnification, Self.range.lowerBound / scale), Self.range.upperBound / scale)
                        showScale = true
                    }
                    .onEnded { _ in
                        guard pinching else { return }
                        let anchor = top
                        self.scale = min(max(((scale * Double(pinch)) * 20).rounded() / 20, Self.range.lowerBound), Self.range.upperBound)
                        pinching = false
                        pinch = 1
                        // The text flowed again: keep reading where one was.
                        DispatchQueue.main.async { if let anchor { proxy.scrollTo(anchor, anchor: .top) } }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { withAnimation { showScale = false } }
                    }
            )
            .overlay(alignment: .top) {
                if showScale {
                    Text("\(Int((scale * Double(pinching ? pinch : 1) * 100).rounded()))%")
                        .font(.ui(.footnote, .semibold)).monospacedDigit()
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(.regularMaterial, in: Capsule())
                        .padding(.top, 10)
                        .transition(.opacity)
                }
            }
            .onChange(of: jump, initial: true) { _, target in
                guard let target else { return }
                withAnimation { proxy.scrollTo(target, anchor: .top) }
                jump = nil
            }
        }
        .fullScreenCover(item: $zoomed) { block in ZoomSheet(block: block, store: store) }
    }
}

struct BlockView: View {
    let block: FlowBlock
    @Bindable var store: PaperStore
    /// How large the page is read: a change draws the block again.
    let scale: Double
    var onComments: () -> Void
    var onAgent: () -> Void
    var onZoom: () -> Void
    @State private var suggestion: EditTarget?
    @State private var commenting = false

    private var isSelected: Bool { store.selected == block.id }
    private var threads: [CommentThread] { store.threads(in: block) }
    private var zoomable: Bool { ["figure", "table", "equation"].contains(block.type) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            content
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8)
                .padding(.vertical, 2)
                .background(isSelected ? Theme.leafSoft : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .padding(.horizontal, -8)
                .overlay(alignment: .topTrailing) {
                    if !threads.isEmpty {
                        Button(action: onComments) {
                            HStack(spacing: 3) { ClientIcon("comments", size: 11); Text("\(threads.count)") }
                                .font(.ui(.caption2, .semibold))
                                .padding(.horizontal, 6).padding(.vertical, 3)
                                .background(Theme.amber.opacity(0.18), in: Capsule()).foregroundStyle(Theme.amber)
                        }
                        .offset(x: 14, y: -6)
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture(count: 2) { if let target = editTarget, store.editing == nil { store.selected = nil; store.begin(target) } else if zoomable { onZoom() } }
                .onTapGesture { tap() }
                .contextMenu { if selectable, store.editing == nil { menu } }
            if isSelected, store.editing == nil { actions.id("\(block.id)/actions").transition(.opacity.combined(with: .move(edge: .top))) }
            if let notes = block.notes {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(notes.enumerated()), id: \.offset) { index, runs in
                        (Text("\(index + 1) ").font(Theme.paper(14)).foregroundColor(.accentColor) + InlineText.text(runs, style: .init(size: 14))).foregroundStyle(Theme.ink2)
                    }
                }
                .padding(.leading, 12).padding(.vertical, 4)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.line).frame(width: 2) }
            }
        }
        .padding(.vertical, spacing * scale)
        .animation(.snappy(duration: 0.18), value: isSelected)
        .sheet(item: $suggestion) { target in
            SuggestionSheet(target: target, store: store)
        }
        .sheet(isPresented: $commenting) {
            ComposeSheet(title: "Comment", quote: InlineText.plain(block.runs ?? block.caption ?? []), action: "Post") { text in
                try await store.comment(path: block.file, start: block.start, end: block.end, quote: quoteSource, content: text)
                store.selected = nil
            }
        }
    }

    /// The block's own source: offsets read a while ago may be off by now, and the server anchors the comment on this text.
    private var quoteSource: String {
        let source = store.source(of: block)
        return source.isEmpty ? InlineText.plain(block.runs ?? block.caption ?? []) : source
    }

    private var spacing: CGFloat {
        switch block.type {
        case "heading": (block.level ?? 2) <= 2 ? 10 : 6
        case "title": 14
        case "equation", "figure", "table": 10
        default: 6
        }
    }

    private var selectable: Bool { !["title", "bibliography", "missing"].contains(block.type) && block.fixed != true }

    private func tap() {
        guard store.editing == nil, selectable else { return }
        store.selected = isSelected ? nil : block.id
    }

    /// What a block offers, as buttons under a picked block and as the menu of a long press.
    @ViewBuilder private var menu: some View {
        if let target = editTarget {
            Button { store.selected = nil; store.begin(target) } label: { Label("Edit", systemImage: "pencil") }
            Button("Suggest", systemImage: "pencil.line") { suggestion = target }
        }
        if zoomable { Button(action: onZoom) { Label("Zoom", systemImage: "arrow.up.left.and.arrow.down.right") } }
        Button { commenting = true } label: { Label("Comment", systemImage: "text.bubble") }
        if store.canEdit {
            Button { Task { await store.pointAgent(at: block); onAgent() } } label: { Label("Ask AI", systemImage: "sparkles") }
        }
    }

    private var actions: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                if let target = editTarget {
                    Button { store.begin(target) } label: { Label { Text("Edit") } icon: { Image(systemName: "pencil") } }
                    Button("Suggest", systemImage: "pencil.line") { suggestion = target }
                }
                if zoomable { Button(action: onZoom) { Label { Text("Zoom") } icon: { ClientIcon("zoom", size: 14) } } }
                Button { commenting = true } label: { Label { Text("Comment") } icon: { ClientIcon("comments", size: 14) } }
                if store.canEdit {
                    Button { Task { await store.pointAgent(at: block); onAgent() } } label: { Label { Text("Ask AI") } icon: { ClientIcon("agent", size: 14) } }
                }
            }
            .buttonStyle(.client)
            .controlSize(.small)
            .padding(.vertical, 1)
        }
        .padding(.top, 6)
    }

    private var editTarget: EditTarget? {
        switch block.type {
        case "para": store.target(id: block.id, path: block.file, start: block.start, end: block.end)
        case "heading": block.edit.flatMap { store.target(id: block.id, path: block.file, start: $0.start, end: $0.end) }
        case "equation", "raw": store.target(id: block.id, path: block.file, start: block.start, end: block.end, code: true)
        default: nil
        }
    }

    @ViewBuilder private var content: some View {
        if let editing = store.editing, editing.id == block.id {
            BlockEditor(target: editing, store: store, size: block.type == "heading" ? headingSize : 18, bold: block.type == "heading")
        } else {
            switch block.type {
            case "title": TitleBlock(block: block, scale: scale)
            case "heading":
                (Text(block.number?.value.isEmpty == false ? "\(block.number!.value)  " : "").font(Theme.paper(headingSize, bold: true))
                    + InlineText.text(block.runs ?? [], style: .init(size: headingSize, bold: true)))
                    .foregroundStyle(Theme.ink)
                    .padding(.top, ((block.level ?? 2) <= 2 ? 14 : 6) * scale)
            case "para":
                InlineText.text(block.runs ?? [], style: .init(size: block.abstract == true ? 16.5 : 18))
                    .foregroundStyle(Theme.ink)
                    .lineSpacing(4.5 * scale)
                    .multilineTextAlignment(block.align == "center" ? .center : .leading)
                    .frame(maxWidth: .infinity, alignment: block.align == "center" ? .center : .leading)
                    .padding(.horizontal, block.abstract == true ? 12 : 0)
            case "list": ListBlock(block: block, store: store, scale: scale)
            case "equation": EquationBlock(block: block, scale: scale)
            case "figure": FigureBlock(block: block, store: store, scale: scale)
            case "table": TableBlock(block: block, store: store, scale: scale)
            case "bibliography": BibliographyBlock(block: block, scale: scale)
            case "raw":
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(block.source ?? "").font(Theme.paperMono(14)).foregroundStyle(Theme.ink2)
                }
                .padding(10).background(Theme.paper2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            case "missing":
                Label(block.path ?? "", systemImage: "questionmark.folder").font(.ui(.footnote)).foregroundStyle(Theme.red)
            default: EmptyView()
            }
        }
    }

    private var headingSize: CGFloat {
        switch block.level ?? 2 {
        case 1: 27
        case 2: 23
        case 3: 20
        default: 18
        }
    }
}

struct TitleBlock: View {
    let block: FlowBlock
    let scale: Double

    var body: some View {
        VStack(spacing: 12 * scale) {
            InlineText.text(block.runs ?? [], style: .init(size: 27))
                .multilineTextAlignment(.center).foregroundStyle(Theme.ink)
            if let authors = block.authors, !authors.isEmpty {
                // Each author: the name, then what stands under it (affiliation, address).
                VStack(spacing: 8 * scale) {
                    ForEach(Array(authors.enumerated()), id: \.offset) { _, lines in
                        VStack(spacing: 1) {
                            ForEach(Array(lines.enumerated()), id: \.offset) { index, runs in
                                InlineText.text(runs, style: .init(size: index == 0 ? 17 : 14.5))
                                    .foregroundStyle(index == 0 ? Theme.ink : Theme.ink3)
                            }
                        }
                    }
                }
            }
            if let date = block.date, !date.isEmpty {
                InlineText.text(date, style: .init(size: 15)).foregroundStyle(Theme.ink2)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 10)
    }
}

struct ListBlock: View {
    let block: FlowBlock
    let store: PaperStore
    let scale: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 7 * scale) {
            ForEach(Array((block.items ?? []).enumerated()), id: \.offset) { index, item in
                let id = "\(block.id)#\(index)"
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.label ?? (block.ordered == true ? "\(index + 1)." : "•"))
                        .font(Theme.paper(18)).foregroundStyle(Theme.ink2).frame(minWidth: 18 * scale, alignment: .trailing)
                    if let editing = store.editing, editing.id == id {
                        BlockEditor(target: editing, store: store, size: 18)
                    } else {
                        InlineText.text(item.runs).foregroundStyle(Theme.ink).lineSpacing(4 * scale)
                            .onTapGesture(count: 2) {
                                if let target = store.target(id: id, path: block.file, start: item.start, end: item.end) { store.selected = nil; store.begin(target) }
                            }
                    }
                }
                .padding(.leading, item.nested == true ? 22 : 0)
            }
        }
    }
}

struct EquationBlock: View {
    let block: FlowBlock
    let scale: Double
    var size: CGFloat = 19

    private var rows: [FlowRow] {
        if case .equation(let rows)? = block.rows { return rows }
        return []
    }

    /// Several rows are set as one aligned formula, so their relation signs line up.
    var tex: String {
        let lines = rows.map(\.tex)
        guard lines.count > 1 || lines.contains(where: { $0.contains("&") }) else { return lines.first ?? "" }
        let gathered = block.env?.hasPrefix("gather") == true || block.env?.hasPrefix("multline") == true
        return "\\begin{\(gathered ? "gather" : "aligned")}\(lines.joined(separator: " \\\\ "))\\end{\(gathered ? "gather" : "aligned")}"
    }

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            DisplayMath(tex: tex, size: size * scale).frame(maxWidth: .infinity)
            let numbers = rows.compactMap(\.number)
            if !numbers.isEmpty {
                VStack(spacing: 10) {
                    ForEach(numbers, id: \.self) { Text("(\($0))").font(Theme.paper(16)).foregroundStyle(Theme.ink2) }
                }
            }
        }
        .padding(.vertical, 4)
    }
}

struct BibliographyBlock: View {
    let block: FlowBlock
    let scale: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 9 * scale) {
            ForEach(block.entries ?? [], id: \.key) { entry in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if let label = entry.label {
                        Text(label).font(Theme.paper(15.5)).foregroundStyle(Theme.ink2).frame(minWidth: 28 * scale, alignment: .trailing)
                    }
                    InlineText.text(entry.runs, style: .init(size: 15.5)).foregroundStyle(Theme.ink).lineSpacing(2.5 * scale)
                }
            }
        }
    }
}

struct TableBlock: View {
    let block: FlowBlock
    let store: PaperStore
    let scale: Double
    /// In the zoom sheet the table stands whole, at its own width, without a scroller of its own.
    var whole = false

    private var rows: [[FlowCell]] {
        if case .table(let rows)? = block.rows { return rows }
        return []
    }

    private func alignment(_ column: Int, _ cell: FlowCell) -> Alignment {
        switch cell.align ?? (block.aligns?.indices.contains(column) == true ? block.aligns![column] : "left") {
        case "center": .center
        case "right": .trailing
        default: .leading
        }
    }

    var body: some View {
        VStack(spacing: 8 * scale) {
            if block.captionFirst == true { caption }
            if whole { grid } else {
                ScrollView(.horizontal, showsIndicators: false) { grid }
                    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                    .frame(maxWidth: .infinity)
            }
            if block.captionFirst != true { caption }
        }
        .frame(maxWidth: whole ? nil : .infinity)
    }

    private var grid: some View {
        Grid(alignment: .leading, horizontalSpacing: 16 * scale, verticalSpacing: 7 * scale) {
            Divider().frame(height: 1.2).overlay(Theme.ink)
            ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
                GridRow {
                    ForEach(Array(row.enumerated()), id: \.offset) { c, cell in
                        let id = "\(block.id)#\(r).\(c)"
                        Group {
                            if !whole, let editing = store.editing, editing.id == id {
                                BlockEditor(target: editing, store: store, size: 16, outset: false).frame(minWidth: 140)
                            } else {
                                InlineText.text(cell.runs, style: .init(size: 16, bold: r < (block.head ?? 0)))
                                    .foregroundStyle(Theme.ink)
                                    .onTapGesture(count: 2) {
                                        guard !whole, let start = cell.start, let end = cell.end, let target = store.target(id: id, path: block.file, start: start, end: end) else { return }
                                        store.selected = nil
                                        store.begin(target)
                                    }
                            }
                        }
                        .gridCellColumns(max(1, cell.span ?? 1))
                        .gridColumnAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: alignment(c, cell))
                    }
                }
                if r + 1 == (block.head ?? 0) { Divider().overlay(Theme.ink2) }
            }
            Divider().frame(height: 1.2).overlay(Theme.ink)
        }
        .fixedSize()
        .padding(.horizontal, 2)
    }

    @ViewBuilder private var caption: some View {
        if let runs = block.caption, !runs.isEmpty || block.number != nil {
            (Text(block.number.map { store.flow?.cjk != nil ? "表 \($0.value)　" : "Table \($0.value). " } ?? "").font(Theme.paper(15.5, bold: true)) + InlineText.text(runs, style: .init(size: 15.5)))
                .foregroundStyle(Theme.ink).multilineTextAlignment(.center)
        }
    }
}

struct FigureBlock: View {
    let block: FlowBlock
    let store: PaperStore
    let scale: Double

    var body: some View {
        VStack(spacing: 8 * scale) {
            if block.drawn == true {
                // Drawn by TeX itself (TikZ, a plot): the phone has no TeX, the PDF shows it.
                Label("Drawn by TeX", systemImage: "chart.xyaxis.line")
                    .font(.ui(.footnote)).foregroundStyle(Theme.ink3)
                    .frame(maxWidth: .infinity, minHeight: 90)
                    .background(Theme.paper2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            } else {
                ForEach(block.images ?? [], id: \.self) { path in
                    if let file = store.file(path) { ProjectImage(api: store.api, projectId: store.projectId, file: file) }
                }
            }
            if let runs = block.caption, !runs.isEmpty || block.number != nil {
                (Text(block.number.map { store.flow?.cjk != nil ? "图 \($0.value)　" : "Figure \($0.value). " } ?? "").font(Theme.paper(15.5, bold: true)) + InlineText.text(runs, style: .init(size: 15.5)))
                    .foregroundStyle(Theme.ink).multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// A figure, a table or a formula over the whole screen, to pinch and move about in.
struct ZoomSheet: View {
    let block: FlowBlock
    let store: PaperStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Theme.paper.ignoresSafeArea()
            Zoomable {
                Group {
                    switch block.type {
                    case "table": TableBlock(block: block, store: store, scale: 1, whole: true).padding(16)
                    case "equation":
                        let tex = EquationBlock(block: block, scale: 1).tex
                        if let rendered = MathRenderer.render(tex, size: 24, display: true) {
                            Image(uiImage: rendered.image).foregroundStyle(Theme.ink).padding(20)
                        } else {
                            // What the renderer cannot set, or will not (MathLimits), is shown as it is written:
                            // a short source on its line, a long one in a column that can be read once enlarged.
                            Text(MathLimits.shown(tex)).font(Theme.paperMono(14)).foregroundStyle(Theme.ink2)
                                .frame(maxWidth: 520, alignment: .leading).fixedSize(horizontal: true, vertical: true).padding(20)
                        }
                    default:
                        VStack(spacing: 12) {
                            ForEach(block.images ?? [], id: \.self) { path in
                                if let file = store.file(path) { ProjectImage(api: store.api, projectId: store.projectId, file: file, natural: true) }
                            }
                        }
                        .padding(8)
                    }
                }
            }
            .ignoresSafeArea()
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.ink)
                    .frame(width: 36, height: 36).background(.regularMaterial, in: Circle())
            }
            .padding(.trailing, 16).padding(.top, 8)
        }
        .statusBarHidden()
    }
}
