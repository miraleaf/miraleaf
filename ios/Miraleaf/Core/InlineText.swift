import SwiftUI

/// Runs of the flow model as one `Text`: styled words, formulas on the baseline, citations and
/// references in the accent colour, footnote marks raised.
@MainActor
enum InlineText {
    struct Style {
        var size: CGFloat = 18
        var bold = false
        var italic = false
        var interface = false
    }

    /// The paper's own type (Theme.paper), scaled as the page is read.
    private static func font(_ style: Style, run: Run? = nil) -> Font {
        let small = run?.sup == true || run?.sub == true || run?.sc == true
        let size = small ? style.size * 0.72 : style.size
        if style.interface {
            if run?.code == true { return .system(size: size * 0.93, design: .monospaced) }
            let face = Theme.sans(size, run?.b == true || style.bold ? .bold : .regular)
            return run?.i == true || style.italic ? face.italic() : face
        }
        if run?.code == true { return Theme.paperMono(size * 0.96) }
        return Theme.paper(size, bold: run?.b == true || style.bold, italic: run?.i == true || style.italic)
    }

    static func text(_ runs: [Run], style: Style = Style()) -> Text {
        var out = Text("")
        let scale = style.interface ? 1 : Theme.paperScale
        for run in runs {
            switch run.t {
            case "text":
                var piece = Text(run.sc == true ? (run.v ?? "").uppercased() : run.v ?? "").font(font(style, run: run))
                if run.u == true { piece = piece.underline() }
                if run.strike == true { piece = piece.strikethrough() }
                if run.sup == true { piece = piece.baselineOffset(style.size * scale * 0.35) }
                if run.sub == true { piece = piece.baselineOffset(-style.size * scale * 0.15) }
                out = out + piece
            case "math":
                if let tex = run.tex, let rendered = MathRenderer.render(tex, size: (style.size * scale * 10).rounded() / 10, display: false) {
                    out = out + Text(Image(uiImage: rendered.image)).baselineOffset(-rendered.descent)
                } else {
                    let mono = style.interface ? Font.system(size: style.size * 0.9, design: .monospaced) : Theme.paperMono(style.size * 0.9)
                    out = out + Text(MathLimits.shown(run.tex ?? "")).font(mono)
                }
            case "cite", "ref":
                var piece = Text(run.v ?? "").font(font(style)).foregroundColor(.accentColor)
                if run.sup == true { piece = piece.font(font(style, run: run)).baselineOffset(style.size * scale * 0.35) }
                out = out + piece
            case "link":
                out = out + Text(run.v ?? "").font(Theme.paperMono(style.size * 0.92)).foregroundColor(.accentColor)
            case "pdfCitation":
                var label = AttributedString(run.v ?? "")
                if let url = run.url, url.hasPrefix("miraleaf-citation://reader?") { label.link = URL(string: url) }
                out = out + Text(label).font(font(style, run: run)).underline()
            case "note":
                out = out + Text(String(run.n ?? 0)).font(Theme.paper(style.size * 0.7)).baselineOffset(style.size * scale * 0.38).foregroundColor(.accentColor)
            case "br":
                out = out + Text("\n")
            default:
                break
            }
        }
        return out
    }

    /// The words alone (a quote for a comment, a title for a list).
    static func plain(_ runs: [Run]) -> String {
        runs.map { run in run.t == "math" ? run.tex ?? "" : run.t == "br" ? " " : run.v ?? "" }.joined()
    }
}
