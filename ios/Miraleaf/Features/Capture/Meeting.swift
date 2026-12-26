import AVFoundation
import SwiftUI

/// One input tap spans all files. Only copied PCM buffers leave the callback.
/// Serial encoding keeps the microphone running during AAC file rotation.
final class MeetingWriter: @unchecked Sendable {
    private let queue = DispatchQueue(label: "miraleaf.meeting.write", qos: .userInitiated)
    private let slots = DispatchSemaphore(value: 32)
    private let folder: URL
    private let duration: Double
    private let speech: LiveSpeech?
    private let start: Double
    private let failure: @Sendable (String) -> Void
    private var file: AVAudioFile?
    private var frames: AVAudioFrameCount = 0
    private var part: Int
    private var seconds = 0.0
    // 只保留最近的音量峰值。在写盘队列取样，音频回调不做界面计算。
    private var peaks: [Float] = []
    var levels: [Float] { queue.sync { peaks } }
    private var finished = false

    init(folder: URL, duration: Double = 55, speech: LiveSpeech? = nil, start: Double = 0, failure: @escaping @Sendable (String) -> Void) throws {
        self.folder = folder
        self.speech = speech
        self.start = start
        self.duration = duration
        self.failure = failure
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        part = (try FileManager.default.contentsOfDirectory(atPath: folder.path))
            .compactMap { Int(($0 as NSString).deletingPathExtension) }.max().map { $0 + 1 } ?? 0
        try checkSpace()
    }

    private func checkSpace() throws {
        if let bytes = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity,
           bytes < 64 * 1024 * 1024 {
            throw APIError(status: 0, message: String(localized: "Storage is low. Free up space to continue recording."))
        }
    }

    func append(_ input: AVAudioPCMBuffer) {
        guard input.frameLength > 0 else { return }
        guard slots.wait(timeout: .now()) == .success else {
            queue.async { self.fail(String(localized: "Recording could not keep up. Check storage and resume.")) }
            return
        }
        guard let copy = AVAudioPCMBuffer(pcmFormat: input.format, frameCapacity: input.frameLength) else {
            slots.signal()
            queue.async { self.fail(String(localized: "Recording failed")) }
            return
        }
        copy.frameLength = input.frameLength
        let source = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input.audioBufferList))
        let dest = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
        for index in source.indices {
            let count = min(source[index].mDataByteSize, dest[index].mDataByteSize)
            if let src = source[index].mData, let dst = dest[index].mData { memcpy(dst, src, Int(count)) }
        }
        queue.async {
            defer { self.slots.signal() }
            guard !self.finished else { return }
            do { try self.write(copy) } catch { self.fail(error.localizedDescription) }
        }
    }

    private func write(_ samples: AVAudioPCMBuffer) throws {
        let format = samples.format
        if file == nil {
            try checkSpace()
            let url = folder.appending(path: String(format: "%08d.m4a", part))
            let writer = try AVAudioFile(forWriting: url, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate,
                AVNumberOfChannelsKey: Int(format.channelCount), AVEncoderBitRateKey: 64000
            ], commonFormat: format.commonFormat, interleaved: format.isInterleaved)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: url.path)
            file = writer
            part += 1
            frames = 0
        }
        try file?.write(from: samples)
        let offset = Double(frames) / format.sampleRate
        speech?.offer(samples, part: part - 1, start: start + seconds - offset, offset: offset)
        if let channel = samples.floatChannelData?[0] {
            var peak: Float = 0
            for i in stride(from: 0, to: Int(samples.frameLength), by: 8) {
                peak = max(peak, abs(channel[i * samples.stride]))
            }
            peaks.append(min(1, peak.squareRoot()))
            if peaks.count > 64 { peaks.removeFirst() }
        }
        seconds += Double(samples.frameLength) / format.sampleRate
        frames += samples.frameLength
        if Double(frames) >= duration * format.sampleRate { file?.close(); file = nil }
    }

    private func fail(_ message: String) {
        guard !finished else { return }
        finished = true
        file?.close()
        file = nil
        failure(message)
    }

    var elapsed: Double { queue.sync { seconds } }
    func close() -> Double {
        queue.sync {
            finished = true
            file?.close()
            file = nil
            return seconds
        }
    }
}

/// Shared by the tabs, the project sheet and the compact recording indicator.
@MainActor @Observable
final class Meeting {
    private let inbox: Inbox
    let speech = LiveSpeech()
    // 仅在同一账号会话内复用用户主动开启的字幕语言。
    private var preferredSpeech: String?

    func captions(_ language: String?) async {
        preferredSpeech = nil
        if let language {
            speech.hints = Capture.speechHints(title: entry?.title ?? "", notes: draft)
            await speech.start(language)
            preferredSpeech = speech.locale
        } else { speech.stop() }
        persist()
    }
    private var engine: AVAudioEngine?
    private var writer: MeetingWriter?
    private var elapsed = 0.0
    private var observers: [NSObjectProtocol] = []
    private var interrupted = false
    private var checkpoint: Task<Void, Never>?
    private(set) var entry: Capture?
    private(set) var requesting = false
    var error: String?
    var recording: Bool { engine != nil }
    private var pausedLevels: [Float] = []
    var levels: [Float] { writer?.levels ?? pausedLevels }
    var time: Double { elapsed + (writer?.elapsed ?? 0) }
    var draft = "" {
        didSet {
            speech.hints = Capture.speechHints(title: entry?.title ?? "", notes: draft)
            checkpoint?.cancel()
            guard entry != nil else { return }
            checkpoint = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(400))
                if !Task.isCancelled { self?.persist() }
            }
        }
    }

    init(inbox: Inbox) {
        self.inbox = inbox
        speech.onCheckpoint = { [weak self] in self?.persist() }
    }

    func start(_ item: Capture) async {
        guard entry == nil, !requesting else { return }
        requesting = true
        defer { requesting = false }
        let granted = await AVAudioApplication.requestRecordPermission()
        guard !Task.isCancelled, UIApplication.shared.applicationState != .background else { return }
        guard granted else { error = String(localized: "Allow microphone access in Settings to record."); return }
        speech.reset()
        draft = ""
        pausedLevels = []
        elapsed = 0
        entry = item
        observe()
        resume()
        if recording, let preferredSpeech { await captions(preferredSpeech) }
    }

    func persist() {
        guard let item = entry else { return }
        do { try inbox.save(itemWithDraft(item)) } catch { self.error = error.localizedDescription }
    }

    func resume() {
        guard let item = entry, !recording else { return }
        interrupted = false
        let session = AVAudioSession.sharedInstance()
        let input = AVAudioEngine()
        do {
            let output = try MeetingWriter(folder: inbox.recordingFolder(item), speech: speech, start: elapsed) { [weak self, weak input] message in
                Task { @MainActor in
                    guard let self, let input, self.entry?.id == item.id, self.engine === input else { return }
                    self.pause()
                    self.error = message
                }
            }
            try session.setCategory(.record, mode: .default)
            try session.setActive(true)
            let node = input.inputNode
            let format = node.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else {
                throw APIError(status: 0, message: String(localized: "Recording failed"))
            }
            try inbox.save(itemWithDraft(item))
            node.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in output.append(buffer) }
            input.prepare()
            do { try input.start() }
            catch { node.removeTap(onBus: 0); _ = output.close(); throw error }
            speech.setRecording(true)
            engine = input
            writer = output
            error = nil
        } catch {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            self.error = error.localizedDescription
        }
    }

    private func itemWithDraft(_ item: Capture) -> Capture {
        var saved = item
        saved.text = draft
        saved.transcript = speech.segments
        saved.liveLocale = speech.locale ?? speech.unsupported
        saved.speechLocale = saved.liveLocale
        return saved
    }

    func pause() {
        interrupted = false
        guard let engine else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        self.engine = nil
        elapsed += writer?.close() ?? 0
        speech.setRecording(false)
        speech.endPart()
        pausedLevels = writer?.levels ?? []
        writer = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        persist()
    }

    func mark() {
        draft += (draft.isEmpty ? "" : "\n") + "[\(clockText(time))] "
        persist()
    }

    @discardableResult func finish() -> Capture? {
        guard let item = entry else { return nil }
        pause()
        checkpoint?.cancel()
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers.removeAll()
        entry = nil
        let recorded = !inbox.clips(item).isEmpty
        let speechUnavailable = speech.unsupported != nil
        var saved = recorded ? itemWithDraft(item) : Capture(.note, title: item.title, text: draft)
        speech.reset()
        do {
            if !recorded && inbox.entries.contains(where: { $0.id == item.id }) { try inbox.remove(item) }
            guard recorded || !draft.isEmpty else { return nil }
            saved.text = draft
            if recorded, saved.liveLocale != nil, inbox.sync.enabled, speechUnavailable {
                saved.liveLocale = nil
                try inbox.save(saved)
                inbox.sync.enqueue(saved)
            } else { try inbox.save(saved) }
        } catch { inbox.error = error.localizedDescription }
        return saved
    }

    private func observe() {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] event in
            let type = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let flags = event.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            MainActor.assumeIsolated {
                guard let self else { return }
                self.interruption(type, options: flags)
            }
        })
        for name in [AVAudioSession.mediaServicesWereResetNotification, .AVAudioEngineConfigurationChange] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] event in
                MainActor.assumeIsolated {
                    guard let self, let engine = self.engine else { return }
                    if name == .AVAudioEngineConfigurationChange && (event.object as? AVAudioEngine !== engine || engine.isRunning) { return }
                    self.pause()
                    self.error = String(localized: "Audio input changed. Check the microphone and resume.")
                }
            })
        }
    }

    private func interruption(_ type: UInt?, options: UInt) {
        if type == AVAudioSession.InterruptionType.began.rawValue && recording {
            pause()
            interrupted = true
        } else if type == AVAudioSession.InterruptionType.ended.rawValue && interrupted {
            interrupted = false
            if AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) { resume() }
        }
    }
}

struct MeetingBanner: View {
    @Environment(Meeting.self) private var meeting
    let open: () -> Void
    var body: some View {
        if meeting.entry != nil {
            HStack {
                Button(action: open) {
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        Label(clockText(meeting.time), systemImage: meeting.recording ? "record.circle.fill" : "pause.circle.fill")
                            .monospacedDigit().foregroundStyle(meeting.recording ? Theme.red : Theme.amber)
                    }
                }
                Spacer()
                Button("Add time marker", systemImage: "bookmark") { meeting.mark() }.labelStyle(.iconOnly)
                Button(meeting.recording ? "Pause" : "Resume") { meeting.recording ? meeting.pause() : meeting.resume() }
                Button("Voice note", systemImage: "chevron.up", action: open).labelStyle(.iconOnly)
            }.font(.ui(.subheadline, .semibold)).padding(.horizontal).frame(minHeight: 46).background(Theme.card)
                .overlay(alignment: .bottom) { Divider() }
        }
    }
}

struct RecordingMeter: View {
    let levels: [Float]
    var body: some View {
        Canvas { context, size in
            let columns = min(64, max(1, Int(size.width / 5)))
            let step = size.width / CGFloat(columns)
            for column in 0..<columns {
                let index = levels.count - columns + column
                let level = index < 0 ? 0 : CGFloat(levels[index])
                let height = max(3, size.height * level)
                let rect = CGRect(x: step * (CGFloat(column) + 0.5) - 1.5,
                                  y: (size.height - height) / 2, width: 3, height: height)
                context.fill(Path(roundedRect: rect, cornerRadius: 1.5),
                             with: .color(level > 0.01 ? Theme.voice : Theme.ink3.opacity(0.4)))
            }
        }
        .frame(maxWidth: 380).frame(height: 56).accessibilityHidden(true)
    }
}

struct RecordingSheet: View {
    let entry: Capture
    let finished: (Capture) -> Void
    @Environment(Meeting.self) private var meeting
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase

    @FocusState private var typing: Bool
    @Environment(\.verticalSizeClass) private var height

    var body: some View {
        @Bindable var meeting = meeting
        NavigationStack {
            VStack(spacing: 12) {
                let compact = typing || height == .compact
                TimelineView(.animation(minimumInterval: 0.16, paused: !meeting.recording || phase != .active)) { _ in
                    HStack(spacing: 10) {
                        Image(systemName: meeting.recording ? "record.circle.fill" : "pause.circle.fill")
                            .foregroundStyle(meeting.recording ? Theme.voice : Theme.amber).font(.title2)
                        Text(clockText(meeting.time)).monospacedDigit()
                            .font(.system(compact ? .title2 : .largeTitle, design: .rounded, weight: .semibold))
                            .foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.6)
                    }
                    if !compact {
                        if meeting.recording || !meeting.levels.isEmpty {
                            RecordingMeter(levels: meeting.levels).opacity(meeting.recording ? 1 : 0.5)
                        } else if meeting.entry != nil { Chip(text: String(localized: "Paused"), tint: Theme.amber) }
                    }
                }
                if meeting.requesting { ProgressView() }
                else if meeting.entry != nil {
                    HStack(spacing: 12) {
                        Button(meeting.recording ? "Pause" : "Resume", systemImage: meeting.recording ? "pause.fill" : "mic.fill") {
                            meeting.recording ? meeting.pause() : meeting.resume()
                        }.buttonStyle(.clientPrimary)
                        Button("Add time marker", systemImage: "bookmark") { meeting.mark() }.buttonStyle(.client)
                    }
                }
                if meeting.entry != nil {
                    HStack {
                        Menu {
                            ForEach(["zh-CN", "en-US"], id: \.self) { language in
                                Button(language == "zh-CN" ? "中文" : "English") {
                                    Task { await meeting.captions(language) }
                                }
                            }
                            if meeting.speech.locale != nil || meeting.speech.unsupported != nil {
                                Button("Stop captions") { Task { await meeting.captions(nil) } }
                            }
                        } label: {
                            Label(meeting.speech.locale == nil ? "Live transcript" : "Transcribing on device",
                                  systemImage: "captions.bubble")
                        }.disabled(meeting.speech.requesting)
                        Spacer()
                        if meeting.speech.requesting { ProgressView() }
                        else if let code = meeting.speech.locale { Text(code).foregroundStyle(Theme.ink3) }
                    }.font(.ui(.subheadline, .semibold))
                    if let warning = meeting.speech.warning {
                        Text(warning).font(.ui(.caption)).foregroundStyle(Theme.amber)
                    } else if meeting.speech.locale != nil && !compact {
                        Text(meeting.speech.preview.isEmpty ? String(localized: "Listening on device…") : String(meeting.speech.preview.suffix(220)))
                            .font(.ui(.callout)).lineLimit(4).truncationMode(.head)
                            .frame(maxWidth: .infinity, alignment: .leading).card(padding: 10)
                    }
                }
                TextEditor(text: $meeting.draft)
                    .focused($typing).scrollContentBackground(.hidden).lineSpacing(5)
                    .overlay(alignment: .topLeading) {
                        if meeting.draft.isEmpty { Text("Add notes here").padding(7).foregroundStyle(Theme.ink3).allowsHitTesting(false) }
                    }
                    .card(padding: 12).disabled(meeting.entry == nil)
                if !compact {
                    Label("Recording continues when locked or in the background. Only record with permission.", systemImage: "lock")
                        .font(.ui(.footnote)).foregroundStyle(Theme.ink2)
                }
            }
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { typing = false }
                }
            }
            .padding().frame(maxWidth: 700).frame(maxWidth: .infinity).sheetCanvas()
            .navigationTitle("Voice note").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Minimize") { dismiss() }.disabled(meeting.entry == nil)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Finish") {
                        if let item = meeting.finish() { finished(item) }
                        dismiss()
                    }.disabled(meeting.requesting)
                }
            }
        }
        .interactiveDismissDisabled()
        .errorAlert($meeting.error)
        .task { if meeting.entry == nil { await meeting.start(entry) } }
        .onChange(of: phase) { _, next in if next != .active { meeting.persist() } }
    }
}
