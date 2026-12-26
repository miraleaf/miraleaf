import AVFoundation
import PDFKit
import Speech
import UIKit

/// Run using ios/checks/media.sh on a booted simulator. No camera or microphone permission is requested.
@main
struct MediaCheck {
    @MainActor static func main() async throws {
        let dir = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let frame = CGRect(x: 0, y: 0, width: 960, height: 360)
        let style: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 52), .foregroundColor: UIColor.black]
        let pdf = dir.appending(path: "two.pdf")
        let bytes = UIGraphicsPDFRenderer(bounds: frame).pdfData { context in
            for line in ["Field trip", "Second leaf"] {
                context.beginPage()
                line.draw(at: CGPoint(x: 68, y: 92), withAttributes: style)
            }
        }
        try await DocumentInput.store(bytes, as: .pdf, to: pdf)
        let result = try await DocumentInput.read(pdf)
        precondition(result.contains("Field trip") && result.contains("Second leaf"))
        let jpg = dir.appending(path: "one.jpg")
        let photo = UIGraphicsImageRenderer(bounds: frame).image { context in
            UIColor.white.setFill()
            context.fill(frame)
            "纸翼测试".draw(at: CGPoint(x: 88, y: 190), withAttributes: style)
            "Paper Glider".draw(at: CGPoint(x: 88, y: 104), withAttributes: style)
        }
        try await DocumentInput.store(photo.pngData()!, as: .photo, to: jpg)
        print("PDF text and image conversion passed")
        let recognized = try await DocumentInput.read(jpg)
        precondition(recognized.contains("Paper Glider") && recognized.contains("纸翼测试"), recognized)
        print("Bilingual Vision OCR passed")
        let formula = UIGraphicsImageRenderer(bounds: frame).image { context in
            UIColor.white.setFill()
            context.fill(frame)
            "Glider equations".draw(at: CGPoint(x: 85, y: 55), withAttributes: style)
            "a = 1/2".draw(at: CGPoint(x: 85, y: 165), withAttributes: style)
        }
        try await DocumentInput.store(formula.pngData()!, as: .photo, to: jpg)
        let tex = try await DocumentInput.latex(jpg, enhance: false) { _, _ in }
        precondition(tex.content.contains("Glider") && tex.content.contains("\\frac{1}{2}"), tex.content)
        let pages = try await DocumentInput.latex(pdf, enhance: false) { _, _ in }
        precondition(pages.content.contains("\\newpage") && pages.content.contains("Second leaf"))
        print("Photo to LaTeX with fraction and two-page PDF passed")

        let layout = UIGraphicsImageRenderer(bounds: frame).image { context in
            UIColor.white.setFill()
            context.fill(frame)
            "a + b".draw(at: CGPoint(x: 360, y: 52), withAttributes: style)
            "y =".draw(at: CGPoint(x: 226, y: 104), withAttributes: style)
            UIColor.black.setFill()
            context.fill(CGRect(x: 334, y: 134, width: 180, height: 4))
            "c + d".draw(at: CGPoint(x: 360, y: 143), withAttributes: style)
            "E = mc".draw(at: CGPoint(x: 90, y: 259), withAttributes: style)
            "2".draw(at: CGPoint(x: 252, y: 242), withAttributes: [.font: UIFont.systemFont(ofSize: 32), .foregroundColor: UIColor.black])
        }
        try await DocumentInput.store(layout.pngData()!, as: .photo, to: jpg)
        let math = try await DocumentInput.latex(jpg, enhance: false) { _, _ in }
        let compact = math.content.replacingOccurrences(of: " ", with: "")
        precondition(compact.contains("y=\\frac{a+b}{c+d}") && compact.contains("E=mc^{2}"), compact)
        print("Positioned numerator, denominator and superscript passed")
        precondition(SpeechIssue.message(NSError(domain: "kLSRErrorDomain", code: 300)) != nil)
        precondition(SpeechIssue.message(NSError(domain: "kAFAssistantErrorDomain", code: 1110)) == nil)
        // 句中停顿、文件提前结束和中英混排都使用语音框架的原始位置。
        var segment = Capture.Segment(start: 92, text: "纸桥B组更稳", complete: true)
        segment.split(at: [(0, 0.3), (2, 2.6), (4, 3.2)], durations: [0.6, 0.5, 0.4], length: 55)
        precondition(!segment.complete && segment.lines.map(\.stamp) == ["01:32", "01:34"])
        precondition(segment.lines.map(\.text).joined() == segment.text)
        var recording = Capture(.audio, title: "纸桥", text: "横梁、纸桥，50")
        recording.liveLocale = "en-US"
        recording.speechLocale = "zh-CN"
        precondition(recording.speechLanguage == "zh")
        precondition(Capture.speechHints(title: recording.title, notes: recording.text) == ["纸桥", "横梁"])
        let talk = "[00:03] 嗯。\n[00:11] 纸桥成功率为百分之三十。\n[00:42] 横梁成本约五元。\n[01:28] 误差是零点零四毫米。\n[02:51] 建议保留横梁。"
        let report = try ResearchCore.call("meetingDraft", [talk, "meeting", "zh"]).text
        precondition(report.contains("30%") && report.contains("0.04毫米") && report.contains("[02:51] 建议保留横梁。"), report)
        let prompt = try ResearchCore.call("summaryPrompt", [talk]).text
        precondition(prompt.contains("1|纸桥成功率为30%"))
        let checked = try ResearchCore.call("localSummary", [talk, "1|纸桥成功率为30%。\n2|横梁成本约8元。", "zh"]).text
        precondition(checked.contains("[00:11]") && !checked.contains("8元"))
        let completed = Capture.Draft(content: report, original: talk, style: "meeting")
        let partial = Capture.Draft(content: "开头", original: "开头", style: "meeting", incomplete: true, automaticPartial: true)
        recording.result = partial
        recording.receiveDraft(completed, unchanged: false)
        precondition(recording.result == partial && recording.alternate == completed)
        recording.alternate = nil
        recording.result?.automaticPartial = nil
        recording.receiveDraft(completed, unchanged: true)
        precondition(recording.result?.content == "开头" && recording.alternate == completed)
        recording.alternate = nil
        recording.result = partial
        recording.receiveDraft(completed, unchanged: true)
        precondition(recording.result == completed && recording.alternate == nil)
        print("Speech gaps, hints, shared minutes and grounded summary passed")
        for locale in ["zh-CN", "en-US"] {
            let supports = SFSpeechRecognizer(locale: Locale(identifier: locale))?.supportsOnDeviceRecognition == true
            print("On-device speech support", locale, supports)
        }
        let audioURL = dir.appending(path: "tone.m4a")
        try makeTone(audioURL)
        let inbox = Inbox(server: URL(string: "https://paper.example.test")!, user: "paper-plane", root: dir)
        for (kind, input, expected) in [(Capture.Kind.photo, jpg, "source.jpg"), (.pdf, pdf, "source.pdf"), (.audio, audioURL, "00000000.m4a")] {
            let entry = Capture(kind, title: "Paper plane", text: "Draft")
            try FileManager.default.copyItem(at: input, to: inbox.asset(entry))
            for include in [false, true] {
                let folder = try await inbox.handoff(entry, to: dir, originals: include)
                let exported = dir.appending(path: folder)
                let manifest = try JSONSerialization.jsonObject(with: Data(contentsOf: exported.appending(path: "capture.json"))) as! [String: Any]
                precondition((manifest["parts"] as? Int ?? 0) == (include ? 1 : 0))
                if include && kind == .pdf { precondition(manifest["pages"] as? Int == 2) }
                let original = exported.appending(path: expected)
                precondition(FileManager.default.fileExists(atPath: original.path) == include)
                if include { precondition(FileManager.default.contentsEqual(atPath: input.path, andPath: original.path)) }
            }
        }
        print("Explicit original export and private text-only export passed")
        let reader = AudioNote()
        reader.load(audioURL)
        precondition(reader.error == nil && reader.length > 0.9)
        reader.seek(0.45)
        precondition(abs(reader.time - 0.45) < 0.1)
        reader.stop()
        print("AAC load and seek passed")
        // Accelerated 65-minute meeting, no microphone or personal recordings involved.
        let folder = dir.appending(path: "parts")
        let format = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1)!
        let block = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 24000)!
        block.frameLength = 24000
        for i in 0..<24000 { block.floatChannelData![0][i] = 0.02 * sin(Float(i) * 0.05) }
        for duration in [2020, 1880] {
            let writer = try MeetingWriter(folder: folder) { failure in fatalError(failure) }
            for second in 1...duration {
                writer.append(block)
                precondition(writer.elapsed == Double(second))
            }
            // 即使连续录制一小时，也只缓存最近的峰值。
            let levels = writer.levels
            precondition(levels.count == 64 && levels.allSatisfy { $0 > 0.1 && $0 <= 1 })
            precondition(writer.close() == Double(duration))
        }
        let clips = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).sorted { $0.path < $1.path }
        precondition(clips.count == 72 && clockText(3900) == "1:05:00")
        let broken = folder.appending(path: "interrupted.m4a")
        try Data("unfinished".utf8).write(to: broken)
        reader.load(clips + [broken])
        precondition(reader.urls.count == clips.count && reader.error != nil)
        print("Meeting seconds", reader.length)
        precondition(abs(reader.length - 3900) < 1)
        reader.speed = 1.5
        let markers = AudioNote.markers(in: "[00:12] takeoff\n[1:04:10] landing\n[22:99] invalid")
        precondition(markers.map(\.seconds) == [12, 3850])
        reader.seek(markers[1].seconds)
        precondition(abs(reader.time - 3850) < 0.15)
        reader.seek(15)
        precondition(abs(reader.time - 15) < 0.15)
        let combined = dir.appending(path: "joined.m4a")
        try await AudioNote.export(Array(clips.prefix(3)), to: combined)
        let merged = try AVAudioPlayer(contentsOf: combined)
        precondition(abs(merged.duration - 165) < 0.3)
        print("65 min, pause/resume, recovery, cross-part seek and M4A export passed")
    }

    private static func makeTone(_ url: URL) throws {
        let file = try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000
        ])
        let data = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 44100)!
        data.frameLength = 44100
        for index in 0..<44100 { data.floatChannelData![0][index] = 0.1 * sin(Float(index) * 0.05) }
        try file.write(from: data)
    }
}
