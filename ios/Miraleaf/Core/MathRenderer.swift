import SwiftUI
import SwiftMath
import UIKit

/// TeX math as images set by SwiftMath (Latin Modern Math): small ones sit on the baseline of a line of text,
/// large ones stand alone. Rendered once per formula, size and mode; drawn as templates, so they take the
/// colour of the text around them, in light and dark.
@MainActor
enum MathRenderer {
    struct Rendered {
        let image: UIImage
        /// How far the image reaches below the baseline.
        let descent: CGFloat
    }

    private static var cache: [String: Rendered?] = [:]

    /// What SwiftMath's reader does not know, written as what it does.
    private static func prepare(_ tex: String) -> String {
        var out = tex
        for (from, to) in [("\\lVert", "\\|"), ("\\rVert", "\\|"), ("\\lvert", "|"), ("\\rvert", "|"), ("\\dots", "\\ldots"), ("\\tfrac", "\\frac"), ("\\dfrac", "\\frac"),
                           ("\\bm", "\\mathbf"), ("\\boldsymbol", "\\mathbf"), ("\\mathbbm", "\\mathbb"), ("\\operatorname*", "\\mathrm"), ("\\operatorname", "\\mathrm"),
                           ("\\nonumber", ""), ("\\notag", ""), ("\\displaystyle", ""), ("\\textstyle", ""), ("\\limits", ""), ("\\,", "\\,")] {
            out = out.replacingOccurrences(of: from, with: to)
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func render(_ tex: String, size: CGFloat, display: Bool) -> Rendered? {
        let key = "\(display ? "D" : "T")\(Int(size * 10))|\(tex)"
        if let hit = cache[key] { return hit }
        let latex = prepare(tex)
        let label = MTMathUILabel()
        label.latex = latex
        label.fontSize = size
        label.labelMode = display ? .display : .text
        label.textAlignment = .left
        label.displayErrorInline = false
        let fitting = label.intrinsicContentSize
        label.frame = CGRect(origin: .zero, size: fitting)
        label.layoutIfNeeded()
        var rendered: Rendered?
        if label.error == nil, let list = label.displayList, fitting.width > 0, fitting.height > 0 {
            let (error, image) = MTMathImage(latex: latex, fontSize: size, textColor: .black, labelMode: display ? .display : .text, textAlignment: .left).asImage()
            if error == nil, let image {
                // MTMathImage centres a formula lower than half the font size in that height.
                let height = list.ascent + list.descent
                let descent = height < size / 2 ? (image.size.height - height) / 2 + list.descent : list.descent
                rendered = Rendered(image: image.withRenderingMode(.alwaysTemplate), descent: descent)
            }
        }
        cache[key] = .some(rendered)
        return rendered
    }
}

/// A formula on its own lines; wider than the screen, it scrolls sideways.
struct DisplayMath: View {
    let tex: String
    var size: CGFloat = 19

    var body: some View {
        if let rendered = MathRenderer.render(tex, size: (size * 10).rounded() / 10, display: true) {
            ScrollView(.horizontal, showsIndicators: false) {
                Image(uiImage: rendered.image).foregroundStyle(Theme.ink)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        } else {
            // What the renderer cannot set is shown as it is written.
            ScrollView(.horizontal, showsIndicators: false) {
                Text(tex.trimmingCharacters(in: .whitespacesAndNewlines)).font(Theme.paperMono(14)).foregroundStyle(Theme.ink2)
            }
        }
    }
}
