import AVFoundation
import Speech
import SwiftUI
#if canImport(LocalSpeech)
import LocalSpeech
#endif

/// A single timeline for legacy voice notes and recovered parts of long recordings.
@MainActor @Observable
final class AudioNote: NSObject, AVAudioPlayerDelegate {
    private struct Clip {
        let url: URL
        let start: Double
        let duration: Double
    }
    private var clips: [Clip] = []
    private var index = 0
    var speed: Float = 1 {
        didSet { player?.enableRate = true; player?.rate = speed }
    }
    private var player: AVAudioPlayer?
    private var recognition: SFSpeechRecognitionTask?
    private var fileTask: Task<Void, Never>?
    private var hints = [String]()
    private var requestID: UUID?
    private var active = false
    private let session = AVAudioSession.sharedInstance()
    private(set) var playing = false
    private(set) var transcribing = false
    private(set) var progress = 0
    private(set) var missed = 0
    var error: String?
    var time: TimeInterval { clips.isEmpty ? 0 : clips[index].start + (player?.currentTime ?? 0) }
    var length: TimeInterval { clips.last.map { $0.start + $0.duration } ?? 0 }
    var urls: [URL] { clips.map(\.url) }

    func load(_ url: URL) { load([url]) }

    func load(_ urls: [URL]) {
        stop()
        clips.removeAll()
        player = nil
        index = 0
        for url in urls {
            guard let sound = try? AVAudioPlayer(contentsOf: url), sound.duration > 0 else { continue }
            clips.append(Clip(url: url, start: length, duration: sound.duration))
            if player == nil { player = sound; player?.delegate = self }
        }
        player?.enableRate = true
        player?.rate = speed
        if clips.isEmpty { error = String(localized: "Could not open") }
        else if clips.count != urls.count { error = String(localized: "Some segments could not be read. Playable audio has been recovered.") }
    }

    func stop() {
        player?.pause()
        playing = false
        if active { try? session.setActive(false, options: .notifyOthersOnDeactivation); active = false }
    }

    func play() {
        guard player != nil else { return }
        if playing { stop(); return }
        do {
            try session.setCategory(.playback, mode: .spokenAudio)
            try session.setActive(true)
            active = true
            if time >= length { seek(0) }
            playing = self.player?.play() ?? false
            if !playing { stop(); error = String(localized: "Could not open") }
        } catch { stop(); self.error = error.localizedDescription }
    }

    func seek(_ time: Double) {
        guard let i = clips.lastIndex(where: { $0.start <= max(time, 0) }) else { return }
        do {
            if i != index {
                let next = try AVAudioPlayer(contentsOf: clips[i].url)
                player?.pause()
                player = next
                index = i
                next.delegate = self
                next.enableRate = true
                next.rate = speed
            }
            player?.currentTime = max(0, min(time - clips[i].start, clips[i].duration))
            if playing, player?.isPlaying == false, player?.play() != true { stop(); error = String(localized: "Could not open") }
        } catch { stop(); self.error = error.localizedDescription }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            guard self.player === player, self.playing else { return }
            if flag, self.index + 1 < self.clips.count { self.seek(self.clips[self.index + 1].start) }
            else { self.stop(); self.seek(0) }
        }
    }

    /// 写入每一个完成段。明确区分用户取消、未授权和实际识别失败。
    typealias Store = (String, Capture.Segment) -> Void
    func transcribe(locale: String, skipping: Set<String>, hints: [String] = [], store: @escaping Store, finished: @escaping (String?) -> Void) async {
        guard !transcribing, !clips.isEmpty else { return }
        stop()
        self.hints = hints
        let id = UUID()
        requestID = id
        transcribing = true
        progress = 0
        missed = 0
        // 使用已安装的离线文件模型，不在录音期间下载资源。实时字幕仍由低延迟识别器处理。
        fileTask = Task {
            var recognized = !skipping.isEmpty
            #if canImport(LocalSpeech)
            if locale.hasPrefix("zh"), OfflineSpeech.installed {
                let model = LocalSpeech(folder: OfflineSpeech.folder)
                while requestID == id && progress < clips.count {
                    let clip = clips[progress], key = clip.url.lastPathComponent
                    if !skipping.contains(key) {
                        guard let lines = try? await model.transcribe(clip.url) else { break }
                        guard requestID == id else { return }
                        // 成功读完的静音片段也已完成。空时间轴不会向纪要加入空白行。
                        if !lines.isEmpty { recognized = true }
                        let cues = lines.map { Capture.Cue(start: clip.start + $0.start, text: $0.text) }
                        store(key, Capture.Segment(start: clip.start, text: lines.map(\.text).joined(), complete: true, cues: cues))
                    }
                    progress += 1
                }
            }
            #endif
            guard requestID == id else { return }
            if progress < clips.count {
                let auth = await withCheckedContinuation { continuation in
                    SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
                }
                guard requestID == id else { return }
                guard auth == .authorized else {
                    cancelTranscription()
                    error = String(localized: "Allow speech recognition in Settings to transcribe.")
                    return
                }
            }
            fileTask = nil
            if progress == clips.count {
                transcribing = false
                requestID = nil
                finished(recognized ? nil : String(localized: "Some segments contained no recognized speech."))
            } else if let fallback = SFSpeechRecognizer(locale: Locale(identifier: locale)), fallback.supportsOnDeviceRecognition {
                recognizeNext(id, fallback, skipping, store, finished)
            } else {
                cancelTranscription()
                finished(String(localized: "On-device speech recognition is unavailable for this language."))
            }
        }
    }

    private func recognizeNext(_ id: UUID, _ recognizer: SFSpeechRecognizer, _ skipping: Set<String>,
                               _ store: @escaping Store, _ finished: @escaping (String?) -> Void) {
        while progress < clips.count && skipping.contains(clips[progress].url.lastPathComponent) { progress += 1 }
        guard progress < clips.count else {
            transcribing = false
            recognition = nil
            requestID = nil
            finished(missed > 0 ? String(localized: "Some segments contained no recognized speech.") : nil)
            return
        }
        let current = progress
        let clip = clips[current]
        let request = SFSpeechURLRecognitionRequest(url: clip.url)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        request.contextualStrings = hints
        recognition = recognizer.recognitionTask(with: request) { [weak self] result, failure in
            guard result?.isFinal == true || failure != nil else { return }
            let issue = SpeechIssue.message(failure)
            let text = result?.isFinal == true ? result?.bestTranscription.formattedString : nil
            let positions = result?.bestTranscription.segments.map { ($0.substringRange.location, $0.timestamp) }
            let durations = result?.bestTranscription.segments.map(\.duration)
            Task { @MainActor in
                guard let self, self.requestID == id, self.progress == current else { return }
                if let text, !text.isEmpty {
                    var segment = Capture.Segment(start: clip.start, text: text, complete: true)
                    segment.split(at: positions ?? [], durations: durations ?? [], length: clip.duration)
                    if !segment.complete { self.missed += 1 }
                    store(clip.url.lastPathComponent, segment)
                } else if let issue {
                    self.cancelTranscription()
                    finished(issue)
                    return
                } else { self.missed += 1 }
                self.progress += 1
                self.recognizeNext(id, recognizer, skipping, store, finished)
            }
        }
    }

    /// Both typed meeting markers and on-device transcript headings use [mm:ss] or [h:mm:ss].
    static func markers(in text: String) -> [(seconds: Double, title: String)] {
        text.split(separator: "\n").compactMap { line in
            guard line.first == "[", let end = line.firstIndex(of: "]") else { return nil }
            let digits = line[line.index(after: line.startIndex)..<end].split(separator: ":", omittingEmptySubsequences: false)
            let fields = digits.compactMap { Int($0) }
            guard (2...3).contains(fields.count), fields.count == digits.count,
                  fields.allSatisfy({ (0...9999).contains($0) }), fields.suffix(2).allSatisfy({ $0 < 60 }) else { return nil }
            return (Double(fields.reduce(0) { $0 * 60 + $1 }), String(line.prefix(55)))
        }
    }

    func cancelTranscription() {
        requestID = nil
        fileTask?.cancel()
        fileTask = nil
        recognition?.cancel()
        recognition = nil
        transcribing = false
    }

    static func export(_ urls: [URL], to target: URL) async throws {
        let composition = AVMutableComposition()
        let failure = APIError(status: 0, message: String(localized: "Could not open"))
        guard let track = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw failure }
        var end = CMTime.zero
        for url in urls {
            try Task.checkCancellation()
            let source = AVURLAsset(url: url)
            guard let audio = try await source.loadTracks(withMediaType: .audio).first else { throw failure }
            let range = try await audio.load(.timeRange)
            try track.insertTimeRange(range, of: audio, at: end)
            end = CMTimeAdd(end, range.duration)
        }
        guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetAppleM4A) else { throw failure }
        try await export.export(to: target, as: .m4a)
    }
}

func clockText(_ seconds: Double) -> String {
    let whole = Int(seconds)
    if whole >= 3600 { return String(format: "%d:%02d:%02d", whole / 3600, whole / 60 % 60, whole % 60) }
    return String(format: "%02d:%02d", whole / 60, whole % 60)
}

struct AudioExport: View {
    let urls: [URL]
    @State private var output = URL.temporaryDirectory.appending(path: UUID().uuidString + ".m4a")
    @State private var ready = false
    @State private var error: String?
    var body: some View {
        VStack(spacing: 20) {
            if ready { ShareLink(item: output) { Label("Share file", systemImage: "square.and.arrow.up") }.buttonStyle(.clientPrimary) }
            else if let error {
                Text(error)
                ShareLink(items: urls) { Label("Share individual parts", systemImage: "square.and.arrow.up") }
            } else { ProgressView("Preparing audio") }
        }
        .padding()
        .presentationDetents([.medium])
        .task {
            do {
                try await AudioNote.export(urls, to: output)
                try Task.checkCancellation()
                ready = true
            } catch { self.error = error.localizedDescription; try? FileManager.default.removeItem(at: output) }
        }
        .onDisappear { if ready { try? FileManager.default.removeItem(at: output) } }
    }
}
