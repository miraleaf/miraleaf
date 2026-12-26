import AVFoundation
import Observation
import Speech

/// 区分静音和服务故障。服务无法启动时不反复提交整场会议的每一个分段。
enum SpeechIssue {
    static func message(_ failure: Error?) -> String? {
        guard let error = failure as NSError? else { return nil }
        switch (error.domain, error.code) {
        case ("kAFAssistantErrorDomain", 1110): return nil
        case ("kLSRErrorDomain", 102):
            return String(localized: "Speech files are missing for this language. Audio is saved. Retry on device or use Desktop MCP.")
        case ("kLSRErrorDomain", 201):
            return String(localized: "Enable Siri or Dictation in Settings to transcribe. Audio is saved.")
        default:
            return String(localized: "On-device speech recognition failed. Audio is saved. Retry or use Desktop MCP.")
        }
    }
}

/// 使用录音器已经复制的 PCM。主线程忙时跳过字幕帧，录音写盘始终优先，残缺段可在结束后补转。
@MainActor @Observable
final class LiveSpeech {
    private nonisolated let slots = DispatchSemaphore(value: 12)
    private var paused = true
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var current = ""
    private var finishing: (id: UUID, key: String, task: SFSpeechRecognitionTask, length: Double)?
    var hints: [String] = []
    // 上一段收到最终回调前，暂存少量下一段的字幕帧，防止同时启动两个系统识别任务。
    private var waiting: [(buffer: AVAudioPCMBuffer, part: Int, start: Double, offset: Double)] = []
    private var generation = UUID()
    private var authorization = UUID()
    private var nextOffset = 0.0
    private var full = false
    private(set) var locale: String?
    private(set) var unsupported: String?
    private(set) var segments: [String: Capture.Segment] = [:]
    private(set) var preview = ""
    private(set) var requesting = false
    var warning: String?
    var onCheckpoint: (() -> Void)?

    func start(_ code: String) async {
        stop()
        let token = authorization
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: code)), recognizer.supportsOnDeviceRecognition else {
            unsupported = code
            warning = String(localized: "On-device speech recognition is unavailable for this language.")
            return
        }
        requesting = true
        let permission = await withCheckedContinuation { callback in
            SFSpeechRecognizer.requestAuthorization { callback.resume(returning: $0) }
        }
        guard authorization == token else { return }
        requesting = false
        guard permission == .authorized else {
            warning = String(localized: "Allow speech recognition in Settings to transcribe.")
            return
        }
        self.recognizer = recognizer
        locale = code
        warning = nil
    }

    nonisolated func offer(_ buffer: AVAudioPCMBuffer, part: Int, start: Double, offset: Double) {
        guard slots.wait(timeout: .now()) == .success else { return }
        Task { @MainActor [weak self, slots] in
            defer { slots.signal() }
            self?.receive(buffer, part: part, start: start, offset: offset)
        }
    }

    func setRecording(_ active: Bool) { paused = !active }

    private func receive(_ buffer: AVAudioPCMBuffer, part: Int, start: Double, offset: Double) {
        guard !paused, let recognizer else { return }
        let key = String(format: "%08d.m4a", part)
        if !current.isEmpty && current != key { endPart(rotate: true) }
        if let pending = finishing {
            if waiting.count < 24 {
                waiting.append((buffer, part, start, offset))
                return
            }
            // 服务迟迟没有响应时，保留录音交给结束后的文件转写。
            pending.task.cancel()
            finishing = nil
            waiting.removeAll()
        }
        if current != key {
            current = key
            preview = ""
            nextOffset = 0
            full = offset == 0
            let req = SFSpeechAudioBufferRecognitionRequest()
            req.requiresOnDeviceRecognition = true
            req.shouldReportPartialResults = true
            req.addsPunctuation = true
            req.contextualStrings = hints
            request = req
            let token = generation
            task = recognizer.recognitionTask(with: req) { [weak self] result, failure in
                let value = result?.bestTranscription.formattedString ?? ""
                let failed = failure != nil
                let issue = SpeechIssue.message(failure)
                let final = result?.isFinal == true
                let positions = final ? result?.bestTranscription.segments.map { ($0.substringRange.location, $0.timestamp) } : nil
                let durations = final ? result?.bestTranscription.segments.map(\.duration) : nil
                Task { @MainActor in
                    guard let self else { return }
                    if let ending = self.finishing, ending.id == token {
                        if final && !failed && !value.isEmpty {
                            var segment = Capture.Segment(start: start, text: value, complete: true)
                            segment.split(at: positions ?? [], durations: durations ?? [], length: ending.length)
                            self.segments[ending.key] = segment
                            self.onCheckpoint?()
                        }
                        if failed || final {
                            self.finishing = nil
                            let frames = self.waiting
                            self.waiting.removeAll()
                            for frame in frames {
                                self.receive(frame.buffer, part: frame.part, start: frame.start, offset: frame.offset)
                            }
                        }
                        return
                    }
                    guard self.generation == token else { return }
                    if !value.isEmpty {
                        self.warning = nil
                        self.preview = value
                        // 实时结果可能缺少尾音，整段在归档后再通过文件补转。
                        self.segments[key] = Capture.Segment(start: start, text: value, complete: false)
                    }
                    if final || failed {
                        self.request = nil
                        self.full = false
                        if let issue { self.warning = issue }
                        self.onCheckpoint?()
                    }
                }
            }
        }
        if abs(offset - nextOffset) > 0.005 { full = false }
        nextOffset = offset + Double(buffer.frameLength) / buffer.format.sampleRate
        request?.append(buffer)
    }

    func endPart(rotate: Bool = false) {
        finishing?.task.cancel()
        waiting.removeAll()
        finishing = nil
        guard !current.isEmpty else { return }
        if rotate, full, let task, request != nil {
            finishing = (generation, current, task, nextOffset)
            request?.endAudio()
        } else { task?.cancel() }
        generation = UUID()
        request = nil
        task = nil
        current = ""
        onCheckpoint?()
    }

    func stop() {
        authorization = UUID()
        requesting = false
        endPart()
        recognizer = nil
        locale = nil
        unsupported = nil
        warning = nil
    }

    func reset() {
        stop()
        hints = []
        segments = [:]
        preview = ""
    }
}
