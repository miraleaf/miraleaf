import AVFoundation
import PhotosUI
import QuickLook
import SwiftUI
import VisionKit
#if canImport(FoundationModels)
import FoundationModels
#endif

extension Capture.Kind {
    var name: LocalizedStringKey {
        switch self {
        case .note: "Quick note"
        case .audio: "Voice note"
        case .pdf: "Document"
        case .photo: "Photo"
        }
    }
    var tint: Color {
        switch self {
        case .note: Theme.amber
        case .audio: Theme.voice
        case .pdf: .accentColor
        case .photo: Theme.teal
        }
    }
    var icon: String {
        switch self {
        case .note: "square.and.pencil"
        case .audio: "waveform"
        case .pdf: "doc.viewfinder"
        case .photo: "photo"
        }
    }
}

struct CaptureView: View {
    var project: PaperStore?
    @Environment(Inbox.self) private var inbox
    @Environment(\.dismiss) private var dismiss
    @Environment(Meeting.self) private var meeting
    @State private var recording: Capture?
    @State private var showing: Capture?
    @State private var pendingDelete: Capture?
    @State private var preferences = false
    @State private var photo: PhotosPickerItem?
    @State private var scanning = false
    @State private var importing = false
    @State private var busy = false
    @State private var search = ""
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.horizontalSizeClass) private var width

    private var visible: [Capture] {
        inbox.entries.filter { $0.id != meeting.entry?.id && (search.isEmpty || ($0.title + " " + $0.sourceText + " " + ($0.result?.content ?? "")).localizedCaseInsensitiveContains(search)) }
    }

    var body: some View {
        @Bindable var inbox = inbox
        NavigationStack {
            List {
                if search.isEmpty {
                    Section {
                        let count = type.isAccessibilitySize ? 1 : (width == .regular ? 4 : 2)
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: count), spacing: 12) {
                            Button { camera() } label: { tile("Scan pages", "doc.viewfinder", .accentColor, featured: true) }
                            Button { recording = meeting.entry ?? Capture(.audio, title: defaultName("Voice note")) } label: {
                                tile(meeting.entry == nil ? "Record" : "Voice note", "waveform", Theme.voice, featured: true)
                            }
                            PhotosPicker(selection: $photo, matching: .images) { tile("Photo", "photo", Theme.teal) }
                            Button { importing = true } label: { tile("PDF or image", "folder", Theme.blue) }
                        }
                        .buttonStyle(TilePress())
                        .disabled(busy)
                        .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                    } footer: {
                        if busy { ProgressView() }
                        else { Label("Captures stay on this device until you share them.", systemImage: "lock").foregroundStyle(Theme.ink3) }
                    }
                }
                let results = visible
                Section {
                    if results.isEmpty {
                        if search.isEmpty {
                            Button { showing = Capture(.note, title: defaultName("Quick note")) } label: {
                                Label("Quick note", systemImage: "square.and.pencil")
                            }
                        } else { ContentUnavailableView.search(text: search).listRowBackground(Color.clear) }
                    }
                    ForEach(results) { entry in
                        Button { showing = entry } label: {
                            HStack(spacing: 12) {
                                SymbolTile(icon: entry.kind.icon, color: entry.kind.tint, size: 40)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(entry.title).font(.ui(.body, .semibold)).foregroundStyle(Theme.ink).lineLimit(2)
                                    if !entry.trimmed.isEmpty { Text(entry.trimmed).font(.ui(.subheadline)).lineLimit(2).foregroundStyle(Theme.ink2) }
                                    if let status = inbox.sync.message(entry.id) {
                                        Label(status, systemImage: "desktopcomputer").font(.ui(.caption)).foregroundStyle(Theme.green)
                                    } else if entry.receivedJob != nil {
                                        Label(entry.alternate == nil ? "Desktop draft received" : "Review desktop result", systemImage: "checkmark.circle")
                                            .font(.ui(.caption)).foregroundStyle(Theme.green)
                                    }
                                    Text(entry.created.formatted(date: .abbreviated, time: .shortened)).font(.ui(.caption)).foregroundStyle(Theme.ink3)
                                }
                                Spacer(minLength: 0)
                                if entry.libraryID != nil { Image(systemName: "books.vertical").foregroundStyle(Theme.green) }
                            }
                            .padding(.vertical, 6).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .listRowBackground(Theme.card)
                        .swipeActions(allowsFullSwipe: false) {
                            Button("Delete", systemImage: "trash", role: .destructive) { pendingDelete = entry }
                        }
                    }
                } header: {
                    SectionLabel(title: search.isEmpty ? "On this device" : "Search results", count: results.count)
                }
            }
            .workspaceList()
            .searchable(text: $search)
            .navigationTitle("Capture")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Desktop MCP", systemImage: "desktopcomputer") { preferences = true }
                }
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("Quick note", systemImage: "square.and.pencil") {
                        showing = Capture(.note, title: defaultName("Quick note"))
                    }
                }
            }
            .confirmationDialog("Delete local copy and notes?", isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }), titleVisibility: .visible, presenting: pendingDelete) { entry in
                Button("Delete", role: .destructive) {
                    do { try inbox.remove(entry) } catch { inbox.error = error.localizedDescription }
                }
            }
            .sheet(isPresented: $preferences) { DesktopSyncSettings() }
            .fullScreenCover(isPresented: $scanning) {
                DocumentCamera { result in
                    scanning = false
                    do {
                        if let scan = try result.get() {
                            let entry = Capture(.pdf, title: defaultName("Document"))
                            ingest(entry) { url in try await DocumentInput.scan(scan, to: url) }
                        }
                    } catch { inbox.error = error.localizedDescription }
                }.ignoresSafeArea()
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if project != nil { MeetingBanner { recording = meeting.entry } }
            }
            .sheet(item: $recording) { entry in
                RecordingSheet(entry: entry) { item in showing = item }
            }
            .navigationDestination(item: $showing) { entry in CaptureEditor(entry: entry, project: project) }
            .onChange(of: photo) { _, item in
                guard let item else { return }
                photo = nil
                ingest(Capture(.photo, title: defaultName("Photo"))) { url in
                    guard let data = try await item.loadTransferable(type: Data.self) else { throw APIError(status: 0, message: String(localized: "Could not open")) }
                    try await DocumentInput.store(data, as: .photo, to: url)
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf, .image]) { result in
                do {
                    let file = try result.get()
                    let kind: Capture.Kind = file.pathExtension.lowercased() == "pdf" ? .pdf : .photo
                    ingest(Capture(kind, title: file.deletingPathExtension().lastPathComponent)) { url in
                        let bytes = try await readPickedFile(file, limit: Int(Download.maxPDF))
                        try await DocumentInput.store(bytes, as: kind, to: url)
                    }
                } catch { inbox.error = error.localizedDescription }
            }
            .errorAlert($inbox.error)
        }
        .interactiveDismissDisabled(busy)
    }

    private func tile(_ title: LocalizedStringKey, _ icon: String, _ color: Color, featured: Bool = false) -> some View {
        let tall = featured || width == .regular
        let layout = tall ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            Image(systemName: icon).font(.system(size: tall ? 28 : 20, weight: .medium)).foregroundStyle(color)
            Text(title).font(.ui(tall ? .headline : .subheadline, .semibold)).foregroundStyle(Theme.ink)
                .multilineTextAlignment(.leading)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: tall ? 106 : 58, alignment: tall ? .leading : .center)
        .background(LinearGradient(colors: [color.opacity(tall ? 0.14 : 0), color.opacity(tall ? 0.045 : 0)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing))
        .background(Theme.card).clipShape(RoundedRectangle(cornerRadius: 17, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 17, style: .continuous).strokeBorder(tall ? color.opacity(0.17) : Theme.line, lineWidth: 0.7))
        .contentShape(Rectangle())
    }

    private func defaultName(_ name: String.LocalizationValue) -> String {
        String(localized: name) + " · " + Date.now.formatted(date: .numeric, time: .shortened)
    }

    private func camera() {
        guard VNDocumentCameraViewController.isSupported else {
            inbox.error = String(localized: "Scanner unavailable. Choose a photo or PDF instead.")
            return
        }
        Task {
            if await AVCaptureDevice.requestAccess(for: .video) { scanning = true }
            else { inbox.error = String(localized: "Allow camera access in Settings to scan.") }
        }
    }

    private func ingest(_ entry: Capture, make: @escaping (URL) async throws -> Void) {
        busy = true
        let url = inbox.asset(entry)
        Task {
            defer { busy = false }
            do {
                try await make(url)
                try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
                try inbox.save(entry)
                showing = entry
            } catch {
                try? FileManager.default.removeItem(at: url)
                inbox.error = error.localizedDescription
            }
        }
    }
}

struct CaptureEditor: View {
    @State var entry: Capture
    var project: PaperStore?
    @Environment(Session.self) private var session
    @Environment(Inbox.self) private var inbox
    @Environment(\.scenePhase) private var phase
    @Environment(Meeting.self) private var meeting
    @State private var exporting = false
    @State private var audio = AudioNote()
    #if canImport(LocalSpeech)
    @State private var hasOfflineModel = OfflineSpeech.installed
    @State private var modelDownload: Task<Void, Never>?
    #endif
    @State private var panel = "notes"
    @State private var preview: URL?
    @State private var recognizing: Task<Void, Never>?
    @State private var pending = false
    @State private var reviewing: Capture.Draft?
    @State private var desktopResult: Capture.Draft?
    @State private var desktop = false
    @State private var offerSync = false
    @State private var reviewingAlternate = false
    @State private var replace: String?
    @State private var pageProgress = ""
    @State private var libraryNote: LibraryItem?
    @State private var collections: [LibraryCollection] = []
    @State private var target: Transfer?
    @State private var message: String?
    @State private var error: String?
    @FocusState private var editing: Bool
    private var asset: URL { inbox.asset(entry) }
    private var readingMinutes: Bool {
        panel == "outline" && entry.result != nil && entry.result?.style != "lecture" && !editing
    }
    private var hasPreview: Bool { entry.kind == .pdf || entry.kind == .photo }
    private var working: Bool { recognizing != nil || audio.transcribing || pending }

    enum Transfer: String, Identifiable {
        case text, attachment, output
        var id: String { rawValue }
    }

    var body: some View {
        VStack(spacing: 12) {
            if !readingMinutes {
                TextField("Title", text: $entry.title, axis: .vertical).lineLimit(1...2)
                    .font(.ui(.title2, .bold)).foregroundStyle(Theme.ink).focused($editing)
            }
            if !editing {
                if hasPreview {
                    HStack {
                        Button("Preview", systemImage: entry.kind.icon) { preview = asset }.buttonStyle(.client)
                        Spacer(minLength: 2)
                        if recognizing != nil {
                            ProgressView()
                            Text(pageProgress).monospacedDigit().font(.ui(.footnote))
                            Button("Cancel") { recognizing?.cancel() }
                        } else {
                            Button("Convert to LaTeX", systemImage: "function") { generate("tex") }.buttonStyle(.clientPrimary).disabled(working)
                        }
                    }
                }
                if entry.kind == .audio && !readingMinutes { audioControls }
                processingBar
                syncBar
                if let message { Text(message).font(.ui(.footnote)).foregroundStyle(Theme.green) }
            }
            if entry.kind == .audio && (entry.transcript?.isEmpty == false || entry.result != nil) {
                if entry.result?.incomplete == true {
                    Label("Partial transcript. Some audio may be missing from these notes.", systemImage: "exclamationmark.triangle")
                        .font(.ui(.footnote)).foregroundStyle(Theme.amber)
                }
                Picker("View", selection: $panel) {
                    Text("My notes").tag("notes")
                    if entry.transcript?.isEmpty == false { Text("Transcript").tag("transcript") }
                    if let draft = entry.result { Text(draft.style == "lecture" ? "Outline" : "Meeting minutes").tag("outline") }
                }.pickerStyle(.segmented)
            }
            noteContent
            if !editing {
                if !readingMinutes && entry.result != nil && entry.libraryID == nil {
                    Text("Saving to the library uses the reviewed draft. The original stays here.")
                        .font(.ui(.caption)).foregroundStyle(Theme.ink2)
                }
                if entry.trimmed.utf16.count > 20_000 { Text("Library notes are limited to 20,000 characters. The full text stays here.").font(.footnote) }
                if entry.result == nil || entry.libraryID != nil {
                    Text(entry.libraryID == nil ? "Only the title and text go to your personal library." : "Local draft. Open the library note to edit the synced copy.").font(.ui(.caption)).foregroundStyle(Theme.ink2)
                }
                HStack {
                    if entry.libraryID == nil {
                        Button("Save to library") { fileNote() }.buttonStyle(.clientPrimary)
                            .disabled(entry.trimmed.isEmpty || entry.title.isEmpty || entry.trimmed.utf16.count > 20_000 || working)
                    } else if let id = entry.libraryID {
                        Button("Open library note", systemImage: "books.vertical") { openNote(id) }.disabled(working)
                    }
                    Spacer()
                    Menu {
                        if entry.result != nil {
                            Button(entry.document ? "Send .tex to project" : "Send .md to project") { target = .output }
                        }
                        Button("Send text as .txt") { target = .text }.disabled(entry.sourceText.isEmpty)
                        if hasPreview { Button("Upload document") { target = .attachment } }
                    } label: { Label("Project", systemImage: "folder.badge.plus") }
                    .disabled(working || (!hasPreview && entry.trimmed.isEmpty))
                }
            }
        }
        .padding(16).frame(maxWidth: 760).frame(maxWidth: .infinity).background(Theme.paper)
        .navigationTitle(entry.kind.name).navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                if editing { Button("Done") { editing = false } }
                else {
                    Menu {
                        if entry.kind == .audio {
                            if audio.urls.count > 1 {
                                Button("Share file", systemImage: "square.and.arrow.up") { exporting = true }
                            } else if let url = audio.urls.first {
                                ShareLink(item: url) { Label("Share file", systemImage: "square.and.arrow.up") }
                            }
                        } else if entry.kind != .note { ShareLink(item: asset) { Label("Share file", systemImage: "square.and.arrow.up") } }
                        if hasPreview { Button("Extract text", systemImage: "text.viewfinder") { recognize() }.disabled(working) }
                        Button("Desktop MCP", systemImage: "desktopcomputer") { desktop = true }.disabled(working)
                        if !entry.trimmed.isEmpty {
                            ShareLink(item: entry.trimmed) { Label("Share notes", systemImage: "text.quote") }
                            Button("Copy for LaTeX", systemImage: "doc.on.doc") { UIPasteboard.general.string = entry.resultBody ?? entry.latex; message = String(localized: "Copied") }
                        }
                    } label: { Image(systemName: "square.and.arrow.up") }
                }
            }
        }
        .confirmationDialog("Replace the edited draft?", isPresented: Binding(get: { replace != nil }, set: { if !$0 { replace = nil } }), presenting: replace) { kind in
            Button("Regenerate", role: .destructive) { generate(kind, confirmed: true) }
        }
        .alert("Use your desktop when processing fails?", isPresented: $offerSync) {
            Button("Enable automatic processing") {
                inbox.sync.setEnabled(true)
                inbox.sync.enqueue(entry)
            }
            Button("Keep on this device", role: .cancel) { inbox.sync.setEnabled(false) }
        } message: { Text("Your encrypted recording or document and notes will be relayed through your server to a signed-in desktop. Results return here automatically. Change this in Capture.") }
        .onChange(of: inbox.entries.first(where: { $0.id == entry.id })?.receivedJob) { _, _ in receiveDesktop() }
        .sheet(isPresented: $desktop, onDismiss: {
            if let result = desktopResult { reviewing = result; desktopResult = nil }
        }) { DesktopCapture(entry: entry) { desktopResult = $0 } }
        .sheet(isPresented: Binding(get: { reviewing != nil }, set: { if !$0 { reviewing = nil } }), onDismiss: { reviewingAlternate = false }) {
            if let draft = reviewing {
                CaptureReview(entry: entry, draft: draft, player: entry.kind == .audio && meeting.entry == nil && !audio.urls.isEmpty ? audio : nil) { value in
                    if reviewingAlternate, entry.alternate == draft {
                        if let returned = entry.alternateTranscript { entry.transcript = returned }
                        entry.alternate = nil
                        entry.alternateTranscript = nil
                    }
                    entry.result = value
                    if value.incomplete == true { entry.result?.automaticPartial = nil }
                    if entry.kind == .audio { panel = "outline" }
                    persist()
                }
            }
        }
        .sheet(item: $libraryNote) { item in SavedItemSheet(item: item, collections: collections) }
        .sheet(item: $target) { mode in
            ProjectTransfer(entry: entry, mode: mode, project: project?.canEdit == true ? project : nil) { path in message = String(localized: "Added to project") + " · " + path }
        }
        .sheet(isPresented: $exporting) { AudioExport(urls: audio.urls) }
        .quickLookPreview($preview)
        .task {
            if entry.kind == .audio {
                audio.load(inbox.clips(entry))
                if entry.result != nil { panel = "outline" }
                else if entry.transcript?.isEmpty == false { panel = "transcript" }
                if let locale = entry.liveLocale, meeting.entry == nil, inbox.sync.state(entry.id) == nil, !audio.urls.isEmpty {
                    transcribe(locale, automatic: true)
                } else if entry.result == nil && inbox.sync.state(entry.id) == nil && !entry.transcriptText.isEmpty {
                    generate("meeting", show: false)
                }
            }
            if entry.kind == .note && entry.text.isEmpty { editing = true }
        }
        // Coalesce keystrokes. Leaving the screen or switching apps still flushes immediately.
        .task(id: entry) {
            try? await Task.sleep(for: .milliseconds(280))
            if !Task.isCancelled { persist() }
        }
        .onChange(of: phase) { _, value in if value == .background { audio.stop(); persist() } }
        .onChange(of: audio.error) { _, failure in if let failure { error = failure; audio.error = nil } }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in audio.stop() }
        .onDisappear { audio.stop(); audio.cancelTranscription(); recognizing?.cancel(); persist() }
        .errorAlert($error)
    }

    @ViewBuilder private var noteContent: some View {
        if panel == "transcript", let transcript = entry.transcript {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    ForEach(transcript.keys.sorted(), id: \.self) { key in
                        if let segment = transcript[key] {
                            ForEach(segment.lines.indices, id: \.self) { i in
                                let cue = segment.lines[i]
                                HStack {
                                    Button {
                                        audio.seek(cue.start)
                                        if !audio.playing { audio.play() }
                                    } label: { Label(cue.stamp, systemImage: "play.fill").monospacedDigit() }
                                    .disabled(working || meeting.entry != nil || audio.urls.isEmpty)
                                    if !segment.complete { Text("Partial transcript").foregroundStyle(Theme.amber) }
                                }.font(.ui(.footnote, .medium))
                                Text(cue.text).textSelection(.enabled).lineSpacing(4)
                            }
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.card(padding: 12)
        } else if readingMinutes, let draft = entry.result {
            MinutesPage(draft.content, title: entry.title, date: entry.meetingDate,
                duration: audio.length > 0 ? clockText(audio.length) : "",
                update: { entry.result?.content = $0; entry.result?.automaticPartial = nil; persist() },
                seek: audio.urls.isEmpty || meeting.entry != nil ? nil : { seconds in
                    guard seconds <= audio.length else { return }
                    audio.seek(seconds)
                    if !audio.playing { audio.play() }
                }, original: { panel = entry.transcript?.isEmpty == false ? "transcript" : "notes" })
                .clipShape(RoundedRectangle(cornerRadius: 12))
        } else if panel == "outline", let draft = entry.result {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    let lines = draft.content.components(separatedBy: .newlines)
                    ForEach(lines.indices, id: \.self) { index in
                        let line = lines[index]
                        if line.hasPrefix("## ") {
                            Text(String(line.dropFirst(3))).font(.ui(.headline)).foregroundStyle(Theme.green)
                        } else if !line.isEmpty {
                            Text(line.replacingOccurrences(of: "- [ ] ", with: "□ ").replacingOccurrences(of: "- [", with: "• ["))
                                .lineSpacing(4).textSelection(.enabled)
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.card(padding: 12)
        } else {
            TextEditor(text: $entry.text)
                .focused($editing).scrollContentBackground(.hidden).font(.ui(.body)).lineSpacing(5)
                .overlay(alignment: .topLeading) {
                    if entry.text.isEmpty { Text("Add notes here").foregroundStyle(Theme.ink3).padding(6).allowsHitTesting(false) }
                }
                .card(padding: 10)
        }
    }

    private var audioControls: some View {
        VStack(spacing: 10) {
            TimelineView(.periodic(from: .now, by: 0.25)) { _ in
                HStack {
                    Button(audio.playing ? "Pause" : "Play", systemImage: audio.playing ? "pause.fill" : "play.fill") { audio.play() }.labelStyle(.iconOnly).buttonStyle(.borderedProminent).buttonBorderShape(.circle).controlSize(.large).tint(Theme.primary)
                    Slider(value: Binding(get: { audio.time }, set: { audio.seek($0) }), in: 0...max(0.01, audio.length))
                    Text(clockText(audio.time) + " / " + clockText(audio.length)).monospacedDigit().font(.ui(.caption, .medium)).foregroundStyle(Theme.ink2).fixedSize()
                }
            }.disabled(working || meeting.entry != nil || audio.urls.isEmpty)
            HStack(spacing: 20) {
                Button("Back 15 seconds", systemImage: "gobackward.15") { audio.seek(audio.time - 15) }
                Button("Forward 15 seconds", systemImage: "goforward.15") { audio.seek(audio.time + 15) }
                Spacer()
                Menu {
                    ForEach([Float(1), 1.25, 1.5, 2], id: \.self) { speed in
                        Button(speed.formatted() + "×") { audio.speed = speed }
                    }
                } label: { Text(audio.speed.formatted() + "×").monospacedDigit() }
                let markers = AudioNote.markers(in: entry.text).filter { $0.seconds <= audio.length }
                if !markers.isEmpty {
                    Menu {
                        ForEach(markers.indices, id: \.self) { i in
                            Button(markers[i].title) { audio.seek(markers[i].seconds) }
                        }
                    } label: { Label("Time markers", systemImage: "bookmark") }
                }
            }
            .labelStyle(.iconOnly).disabled(working || meeting.entry != nil || audio.urls.isEmpty)
            if audio.transcribing { HStack { ProgressView(value: Double(audio.progress), total: Double(audio.urls.count)); Button("Cancel") { audio.cancelTranscription() } } }
            else {
                Menu {
                    ForEach(["zh-CN", "en-US"], id: \.self) { code in
                        Button(code == "zh-CN" ? "中文" : "English") {
                            transcribe(code)
                        }
                    }
                    #if canImport(LocalSpeech)
                    Divider()
                    if hasOfflineModel {
                        Button("Remove SenseVoice", systemImage: "trash", role: .destructive) {
                            do {
                                try FileManager.default.removeItem(at: OfflineSpeech.folder)
                                hasOfflineModel = false
                            } catch { self.error = error.localizedDescription }
                        }
                    } else {
                        Button("Download SenseVoice for Chinese (240 MB)", systemImage: "arrow.down.circle") {
                            modelDownload = Task {
                                defer { modelDownload = nil }
                                do {
                                    try await OfflineSpeech.install()
                                    hasOfflineModel = true
                                    message = String(localized: "Chinese transcription now uses SenseVoice.")
                                } catch {
                                    if !Task.isCancelled { self.error = String(localized: "Model download failed. System transcription is still available.") }
                                }
                            }
                        }.disabled(modelDownload != nil)
                    }
                    #endif
                } label: { Label("Transcribe on device", systemImage: "waveform") }
                .disabled(working || meeting.entry != nil || audio.urls.isEmpty)
                #if canImport(LocalSpeech)
                if modelDownload != nil {
                    HStack {
                        ProgressView()
                        Text("SenseVoice · 240 MB")
                        Button("Cancel") { modelDownload?.cancel() }
                    }.font(.ui(.footnote))
                } else if hasOfflineModel {
                    Text("中文 · SenseVoice").font(.ui(.footnote)).foregroundStyle(Theme.ink2)
                }
                #endif
            }
        }.card(padding: 12)
    }

    private var processingBar: some View {
        HStack(spacing: 14) {
            if entry.kind == .audio && recognizing != nil {
                ProgressView()
                Button("Cancel") { recognizing?.cancel() }
            }
            if readingMinutes && audio.playing {
                Button("Pause", systemImage: "pause.fill") { audio.stop() }.labelStyle(.iconOnly)
            }
            if let draft = entry.result {
                Button(readingMinutes ? "Review notes" : (entry.document ? "Review LaTeX" : "Structured notes"), systemImage: "doc.text.magnifyingglass") {
                    recognizing?.cancel()
                    reviewing = draft
                }
                    .font(.ui(.subheadline, .semibold))
            }
            if !entry.document && !entry.sourceText.isEmpty {
                Menu {
                    Button("Meeting minutes") { generate("meeting") }
                    Button("Lecture outline") { generate("lecture") }
                } label: { Label("Organize", systemImage: "text.badge.checkmark") }.disabled(working)
            }
            Spacer(minLength: 0)
            Button("Desktop MCP", systemImage: "desktopcomputer") { desktop = true }.disabled(working)
        }.font(.ui(.footnote, .medium)).frame(minHeight: 34)
    }

    private func generate(_ style: String, confirmed: Bool = false, show: Bool = true, partial: Bool = false) {
        if entry.result != nil && !confirmed { replace = style; return }
        if style == "tex" {
            let input = asset
            pageProgress = ""
            recognizing = Task {
                defer { recognizing = nil }
                do {
                    let draft = try await DocumentInput.latex(input) { page, total in
                        Task { @MainActor in pageProgress = "\(page) / \(total)" }
                    }
                    try Task.checkCancellation()
                    entry.result = draft
                    persist()
                    if draft.incomplete == true && inbox.sync.enabled { inbox.sync.enqueue(entry) }
                    reviewing = draft
                } catch { if !Task.isCancelled { fallback(error.localizedDescription) } }
            }
        } else {
            do {
                let source = entry.sourceText
                let language = Locale.preferredLanguages.first?.hasPrefix("zh") == true ? "zh" : "en"
                let content = try ResearchCore.call("meetingDraft", [source, style, language]).text
                guard !content.isEmpty else { return }
                var draft = Capture.Draft(content: content, original: source, style: style)
                let missing = entry.kind == .audio && !entry.transcriptText.isEmpty &&
                    audio.urls.contains { entry.transcript?[$0.lastPathComponent]?.complete != true }
                if partial || missing {
                    draft.incomplete = true
                    draft.automaticPartial = !show && style == "meeting"
                }
                entry.result = draft
                if entry.kind == .audio { panel = "outline" }
                persist()
                // 只取音频产生的文字，绝不能把手写笔记或已有草稿拼入网络请求。
                let transcript = entry.transcriptText
                if style == "meeting", entry.kind == .audio, draft.incomplete != true,
                   !transcript.isEmpty, inbox.sync.minutesAI {
                    recognizing = Task { [draft] in
                        defer { recognizing = nil }
                        do {
                            let requests = try ResearchCore.call("minutesRequests", [transcript, language]).list
                            var answers = [String]()
                            for request in requests {
                                try Task.checkCancellation()
                                guard inbox.sync.minutesAI, entry.result == draft, entry.sourceText == source else { return }
                                let reply: JSON = try await session.api.send("POST", "/api/captures/minutes", [
                                    "language": language, "rows": request["rows"].list.map(\.text), "consent": true
                                ])
                                answers.append(reply["answer"].text)
                            }
                            try Task.checkCancellation()
                            guard inbox.sync.minutesAI, reviewing == nil, entry.result == draft, entry.sourceText == source else { return }
                            let content = try ResearchCore.call("minutesResponse", [transcript, draft.content, language, answers]).text
                            if !content.isEmpty && content != draft.content {
                                entry.result?.content = content
                                persist()
                            } else { message = String(localized: "AI minutes unavailable. Transcript excerpts are saved.") }
                        } catch {
                            if Task.isCancelled { return }
                            message = String(localized: "AI minutes unavailable. Transcript excerpts are saved.")
                        }
                        if show && reviewing == nil { reviewing = entry.result }
                    }
                    return
                }
                if show { reviewing = draft }
            } catch {
                if entry.kind == .audio { fallback(error.localizedDescription) }
                else { self.error = error.localizedDescription }
            }
        }
    }

    private func transcribe(_ locale: String, automatic: Bool = false) {
        let changedLanguage = entry.speechLocale != nil && entry.speechLocale != locale
        entry.speechLocale = locale
        let completed = Set((entry.transcript ?? [:]).filter { $0.value.complete && !changedLanguage }.keys)
        // 手动选择语言且已全部完成时允许重新转写。逐段覆盖原位置。
        let done = audio.urls.allSatisfy { completed.contains($0.lastPathComponent) }
        #if canImport(LocalSpeech)
        let refine = entry.canRefreshDraft && locale.hasPrefix("zh") && OfflineSpeech.installed
        #else
        let refine = false
        #endif
        if automatic && done && !refine {
            entry.liveLocale = nil
            persist()
            if entry.canRefreshDraft { generate("meeting", confirmed: true, show: false) }
            return
        }
        let skipping = done || refine ? Set<String>() : completed
        Task {
            let hints = Capture.speechHints(title: entry.title, notes: entry.text)
            await audio.transcribe(locale: locale, skipping: skipping, hints: hints, store: { key, segment in
                if let old = entry.transcript?[key] {
                    if segment.text.isEmpty && !old.text.isEmpty { return }
                    if !segment.complete && (old.complete || old.text.count > segment.text.count) { return }
                }
                if entry.transcript == nil { entry.transcript = [:] }
                if entry.transcript?.isEmpty == true && entry.result == nil { panel = "transcript" }
                entry.transcript?[key] = segment
                persist()
            }, finished: { failure in
                entry.liveLocale = nil
                persist()
                if let failure {
                    if !entry.transcriptText.isEmpty && entry.canRefreshDraft {
                        generate("meeting", confirmed: true, show: false, partial: true)
                    }
                    fallback(failure)
                    return
                }
                guard !entry.transcriptText.isEmpty else { return }
                if entry.canRefreshDraft { generate("meeting", confirmed: true, show: false) }
                else { message = String(localized: "Transcript updated. Organize again to refresh your notes.") }
            })
        }
    }

    @ViewBuilder private var syncBar: some View {
        if let status = inbox.sync.message(entry.id) {
            HStack {
                Label(status, systemImage: "desktopcomputer")
                Spacer()
                if inbox.sync.state(entry.id) == "failed" {
                    Button("Retry") { inbox.sync.enqueue(entry) }
                }
                Button("Cancel") { inbox.sync.cancel(entry.id) }
            }.font(.ui(.footnote)).foregroundStyle(Theme.ink2)
        } else if let alternate = entry.alternate {
            Button("Review desktop result", systemImage: "doc.on.doc") {
                reviewingAlternate = true
                reviewing = alternate
            }.font(.ui(.footnote))
        }
    }

    private func fallback(_ failure: String) {
        if inbox.sync.enabled { inbox.sync.enqueue(entry) }
        else if inbox.sync.undecided { offerSync = true }
        else { error = failure }
    }

    private func receiveDesktop() {
        guard let saved = inbox.entries.first(where: { $0.id == entry.id }),
              saved.receivedJob != entry.receivedJob else { return }
        entry.receivedJob = saved.receivedJob
        entry.liveLocale = saved.liveLocale
        if entry.text != saved.text || reviewing != nil {
            entry.alternate = saved.alternate ?? saved.result
            entry.alternateTranscript = saved.alternate == nil ? saved.transcript : saved.alternateTranscript
        } else {
            entry.result = saved.result
            entry.transcript = saved.transcript
            entry.alternateTranscript = saved.alternateTranscript
            entry.alternate = saved.alternate
        }
        if entry.kind == .audio && !editing && entry.result != nil { panel = "outline" }
        message = String(localized: "Desktop draft received")
    }

    private func append(_ text: String) {
        guard !text.isEmpty else { fallback(String(localized: "No text recognized")); return }
        entry.text += (entry.text.isEmpty ? "" : "\n\n") + text
    }

    private func persist() {
        receiveDesktop()
        let existing = inbox.entries.first { $0.id == entry.id }
        if existing == entry || (entry.kind == .note && entry.trimmed.isEmpty && existing == nil) { return }
        do { try inbox.save(entry) } catch { inbox.error = error.localizedDescription; self.error = error.localizedDescription }
    }

    private func recognize() {
        recognizing = Task {
            defer { recognizing = nil }
            do {
                let result = try await DocumentInput.read(asset)
                if !Task.isCancelled { append(result) }
            } catch { if !Task.isCancelled { fallback(error.localizedDescription) } }
        }
    }

    private func openNote(_ id: String) {
        pending = true
        Task {
            defer { pending = false }
            do {
                let home: LibraryHome = try await session.api.get("/api/library")
                collections = home.collections
                libraryNote = try await session.api.get("/api/library/items/\(id)")
            } catch let problem as APIError where problem.status == 404 {
                entry.libraryID = nil
                persist()
                error = String(localized: "The saved note is unavailable. You can save a new copy.")
            } catch { self.error = error.localizedDescription }
        }
    }

    private func fileNote() {
        pending = true
        Task {
            defer { pending = false }
            do {
                let saved = try await session.api.fileNote(entry)
                entry.libraryID = saved.id
                persist()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct ProjectTransfer: View {
    let entry: Capture
    let mode: CaptureEditor.Transfer
    let project: PaperStore?
    let sent: (String) -> Void
    @Environment(Session.self) private var session
    @Environment(Inbox.self) private var inbox
    @Environment(\.dismiss) private var dismiss
    private var suffix: String { mode == .output ? entry.resultSuffix : mode == .text ? "txt" : entry.suffix }
    @State private var projects: [ProjectSummary] = []
    @State private var selected: String?
    @State private var name = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Project") {
                    if let project { Text(project.detail?.name ?? "") }
                    else {
                        Picker("Project", selection: $selected) {
                            Text("Select a project").tag(String?.none)
                            ForEach(projects) { item in Text(item.name).tag(Optional(item.id)) }
                        }
                    }
                }
                Section {
                    TextField("File name", text: $name).autocorrectionDisabled().textInputAutocapitalization(.never)
                } footer: {
                    Text(mode == .attachment ? "Project members will see the entire document." : "Project members will see this text file.")
                }
            }
            .workspaceForm()
            .navigationTitle("Add to project").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Upload") { upload() }.disabled(selected == nil || busy || !name.lowercased().hasSuffix("." + suffix))
                }
            }
            .disabled(busy).interactiveDismissDisabled(busy)
            .task {
                name = "captures/\(entry.stem)." + suffix
                if let project { selected = project.projectId; return }
                do {
                    let list: [ProjectSummary] = try await session.api.get("/api/projects")
                    projects = list.filter { ["owner", "editor"].contains($0.role) }
                } catch { self.error = error.localizedDescription }
            }
            .errorAlert($error)
        }
    }

    private func upload() {
        guard let selected else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let bytes: Data
                switch mode {
                case .text: bytes = Data(entry.sourceText.utf8)
                case .output: bytes = Data(entry.trimmed.utf8)
                case .attachment: bytes = try await readPickedFile(inbox.asset(entry), limit: 16 * 1024 * 1024)
                }
                try await session.api.createFile(project: selected, name: name, bytes: bytes)
                await project?.reload()
                sent(name)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}
