import Foundation
import AVFoundation
import CryptoKit
import SherpaOnnxC

/// 桌面和手机共用的中文文件识别器。每次只保留几十秒 PCM，按低能量停顿切段。
public actor LocalSpeech {
    public struct Utterance: Codable, Sendable {
        public let start: Double
        public let text: String
    }
    public enum Failure: Error { case model, decoder, audio }
    public static let files = [
        ("model.int8.onnx", "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
        ("tokens.txt", "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc")
    ]
    public static func verify(_ file: URL, digest: String) throws {
        let input = try FileHandle(forReadingFrom: file)
        defer { try? input.close() }
        var sha = SHA256()
        while let bytes = try input.read(upToCount: 1 << 20), !bytes.isEmpty {
            try Task.checkCancellation()
            sha.update(data: bytes)
        }
        guard sha.finalize().map({ String(format: "%02x", $0) }).joined() == digest else { throw Failure.model }
    }

    private let folder: URL
    private var recognizer: OpaquePointer?
    public init(folder: URL) { self.folder = folder }
    deinit { if let recognizer { SherpaOnnxDestroyOfflineRecognizer(recognizer) } }

    private func load() throws -> OpaquePointer {
        if let recognizer { return recognizer }
        for (file, digest) in Self.files { try Self.verify(folder.appendingPathComponent(file), digest: digest) }
        var config = SherpaOnnxOfflineRecognizerConfig()
        config.feat_config.sample_rate = 16000
        config.feat_config.feature_dim = 80
        config.model_config.num_threads = 3
        config.model_config.sense_voice.use_itn = 1
        let model = folder.appendingPathComponent(Self.files[0].0).path
        let tokens = folder.appendingPathComponent(Self.files[1].0).path
        recognizer = model.withCString { weights in
            tokens.withCString { vocab in
                "zh".withCString { lang in
                    config.model_config.sense_voice.model = weights
                    config.model_config.sense_voice.language = lang
                    config.model_config.tokens = vocab
                    return SherpaOnnxCreateOfflineRecognizer(&config)
                }
            }
        }
        guard let recognizer else { throw Failure.model }
        return recognizer
    }

    private func decode(_ samples: ArraySlice<Float>, with engine: OpaquePointer) throws -> String {
        guard let stream = SherpaOnnxCreateOfflineStream(engine) else { throw Failure.decoder }
        defer { SherpaOnnxDestroyOfflineStream(stream) }
        samples.withUnsafeBufferPointer { SherpaOnnxAcceptWaveformOffline(stream, 16000, $0.baseAddress, Int32($0.count)) }
        SherpaOnnxDecodeOfflineStream(engine, stream)
        guard let result = SherpaOnnxGetOfflineStreamResult(stream) else { throw Failure.decoder }
        defer { SherpaOnnxDestroyOfflineRecognizerResult(result) }
        guard let text = result.pointee.text else { return "" }
        return String(cString: text).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func cut(_ samples: [Float]) -> Int {
        if samples.count <= 26 * 16000 { return samples.count }
        var minEnergy = Double.infinity, boundary = 0
        for start in stride(from: 15 * 16000, through: 25 * 16000 - 4800, by: 1600) {
            let energy = samples[start..<(start+4800)].reduce(0.0) { $0 + Double($1) * Double($1) }
            if energy < minEnergy { minEnergy = energy; boundary = start + 2400 }
        }
        return boundary
    }

    public func transcribe(_ url: URL) throws -> [Utterance] {
        let engine = try load()
        let file = try AVAudioFile(forReading: url)
        let input = file.processingFormat
        guard let mono = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
              let converter = AVAudioConverter(from: input, to: mono),
              let buffer = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: 16000) else { throw Failure.audio }
        var samples = [Float](), offset = 0, results = [Utterance]()
        var finished = false
        while !finished || !samples.isEmpty {
            try Task.checkCancellation()
            if !finished && samples.count <= 26 * 16000 {
                var issue: NSError?
                let status = converter.convert(to: buffer, error: &issue) { frames, state in
                    guard let source = AVAudioPCMBuffer(pcmFormat: input, frameCapacity: frames),
                          (try? file.read(into: source)) != nil, source.frameLength > 0 else {
                        state.pointee = .endOfStream
                        return nil
                    }
                    state.pointee = .haveData
                    return source
                }
                if let issue { throw issue }
                if status == .error || status == .inputRanDry { throw Failure.audio }
                if status == .endOfStream { finished = true }
                if buffer.frameLength > 0, let data = buffer.floatChannelData {
                    samples.append(contentsOf: UnsafeBufferPointer(start: data[0], count: Int(buffer.frameLength)))
                } else if !finished { throw Failure.audio }
                continue
            }
            let length = cut(samples)
            let text = try decode(samples.prefix(length), with: engine)
            if !text.isEmpty { results.append(Utterance(start: Double(offset) / 16000, text: text)) }
            samples.removeFirst(length)
            offset += length
        }
        return results
    }
}
