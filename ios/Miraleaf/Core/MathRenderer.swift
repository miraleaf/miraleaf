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
    /// The area of the images kept, in pt².
    private static var kept: CGFloat = 0

    /// Keeps a result. Many large formulas would otherwise add up without end: past a limit the store starts anew.
    private static func keep(_ key: String, _ rendered: Rendered?) {
        let area = rendered.map { $0.image.size.width * $0.image.size.height } ?? 0
        if kept + area > MathLimits.kept || cache.count >= MathLimits.entries {
            cache.removeAll()
            kept = 0
        }
        cache[key] = .some(rendered)
        kept += area
    }

    /// What SwiftMath's reader does not know, written as what it does. `\textcolor` is written as `\color`, which
    /// SwiftMath reads the same way (the images take the text's colour anyway): SwiftMath 1.7.3 stops the app on
    /// `x\textcolor{red}{\frac{1}{2}}`, whatever follows an atom in that colour and is not plain characters.
    private static func prepare(_ tex: String) -> String {
        var out = tex
        for (from, to) in [("\\lVert", "\\|"), ("\\rVert", "\\|"), ("\\lvert", "|"), ("\\rvert", "|"), ("\\dots", "\\ldots"), ("\\tfrac", "\\frac"), ("\\dfrac", "\\frac"),
                           ("\\bm", "\\mathbf"), ("\\boldsymbol", "\\mathbf"), ("\\mathbbm", "\\mathbb"), ("\\operatorname*", "\\mathrm"), ("\\operatorname", "\\mathrm"),
                           ("\\textcolor", "\\color"), ("\\nonumber", ""), ("\\notag", ""), ("\\displaystyle", ""), ("\\textstyle", ""), ("\\limits", ""), ("\\,", "\\,")] {
            out = out.replacingOccurrences(of: from, with: to)
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// nil for what SwiftMath cannot set and for what is past a limit (`MathLimits`): shown as its source.
    static func render(_ tex: String, size: CGFloat, display: Bool) -> Rendered? {
        // Longer than anything that passes: not looked up or kept, so a megabyte of source is not hashed at every draw.
        guard tex.utf8.count <= MathLimits.length * 4 else { return nil }
        let key = "\(display ? "D" : "T")\(Int(size * 10))|\(tex)"
        if let hit = cache[key] { return hit }
        let latex = prepare(tex)
        var rendered: Rendered?
        // Before SwiftMath sees it: its reader and its typesetter go as deep as the formula does.
        if MathLimits.allows(latex) {
            let label = MTMathUILabel()
            label.latex = latex
            label.fontSize = size
            label.labelMode = display ? .display : .text
            label.textAlignment = .left
            label.displayErrorInline = false
            let fitting = label.intrinsicContentSize
            // Before any image is made: the size is known once the formula is set.
            if label.error == nil, fitting.width > 0, fitting.height > 0, MathLimits.allows(fitting) {
                label.frame = CGRect(origin: .zero, size: fitting)
                label.layoutIfNeeded()
                if let list = label.displayList {
                    let (error, image) = MTMathImage(latex: latex, fontSize: size, textColor: .black, labelMode: display ? .display : .text, textAlignment: .left).asImage()
                    if error == nil, let image {
                        // MTMathImage centres a formula lower than half the font size in that height.
                        let height = list.ascent + list.descent
                        let descent = height < size / 2 ? (image.size.height - height) / 2 + list.descent : list.descent
                        rendered = Rendered(image: image.withRenderingMode(.alwaysTemplate), descent: descent)
                    }
                }
            }
        }
        keep(key, rendered)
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
                Text(MathLimits.shown(tex)).font(Theme.paperMono(14)).foregroundStyle(Theme.ink2)
            }
        }
    }
}
