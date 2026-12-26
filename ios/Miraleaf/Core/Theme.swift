import SwiftUI
import UIKit

/// The colours of the web app's page (`web/src/styles.css`), with a dark counterpart.
enum Theme {
    private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((value >> 16) & 0xff) / 255, green: CGFloat((value >> 8) & 0xff) / 255, blue: CGFloat(value & 0xff) / 255, alpha: 1)
        })
    }

    static let paper = dynamic(0xf7f8fb, 0x10131c)
    static let paper2 = dynamic(0xf2f4f9, 0x191e2b)
    static let card = dynamic(0xffffff, 0x1d2331)
    static let ink = dynamic(0x192039, 0xf1f3fc)
    static let ink2 = dynamic(0x47516a, 0xc4cce1)
    static let ink3 = dynamic(0x657089, 0x9ca9c3)
    static let line = dynamic(0xe0e4ee, 0x31394e)
    static let line2 = dynamic(0xcfd5e2, 0x424d66)
    static let paper3 = dynamic(0xe9ecf4, 0x283045)
    static let leafSoft = dynamic(0xebedff, 0x2b3157)
    static let amber = dynamic(0x915c0a, 0xf4bd62)
    static let red = dynamic(0xb23a2e, 0xff928a)
    static let redSoft = dynamic(0xfbe7e3, 0x40221e)
    static let green = dynamic(0x217548, 0x76d6a9)
    static let greenSoft = dynamic(0xe2f3e4, 0x1d3521)

    static let canvas = dynamic(0xe9edf4, 0x0d1017)
    static let sheet = dynamic(0xffffff, 0x171c28)
    static let primary = dynamic(0x3b3fa6, 0x545bc8)
    static let teal = dynamic(0x17766e, 0x74d6c8)
    static let blue = dynamic(0x305f9d, 0x91bcff)
    static let violet = dynamic(0x7451ae, 0xc9aaff)
    static let voice = dynamic(0xc03e49, 0xff878f)
    static let shadow = Color(red: 0.07, green: 0.11, blue: 0.28)

    // MARK: Type — the client's own: Instrument Sans for the interface, Instrument Serif for the wordmark, and for the
    // paper the Computer Modern of its Visual page (KaTeX_Main), with Songti for Chinese as on the desktop.

    private static func sansName(_ weight: Font.Weight) -> String {
        switch weight {
        case .medium: "InstrumentSans-Medium"
        case .semibold: "InstrumentSans-SemiBold"
        case .bold, .heavy, .black: "InstrumentSans-Bold"
        default: "InstrumentSans-Regular"
        }
    }

    /// Interface text of a fixed size.
    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .custom(sansName(weight), fixedSize: size) }
    static func sansUI(_ size: CGFloat, _ weight: Font.Weight = .regular) -> UIFont { UIFont(name: sansName(weight), size: size) ?? .systemFont(ofSize: size) }

    /// Miraleaf wordmark.
    static func display(_ size: CGFloat, italic: Bool = false) -> Font { .custom(italic ? "InstrumentSerif-Italic" : "InstrumentSerif-Regular", fixedSize: size) }

    /// How large the paper is read: pinching the page changes it (1 = as designed).
    static var paperScale: CGFloat = 1

    private static var paperFonts: [String: UIFont] = [:]
    /// The paper's own text at a size before scaling.
    static func paperUI(_ size: CGFloat, bold: Bool = false, italic: Bool = false) -> UIFont {
        let scaled = (size * paperScale * 10).rounded() / 10
        let key = "\(scaled)|\(bold)|\(italic)"
        if let hit = paperFonts[key] { return hit }
        let name = bold && italic ? "KaTeX_Main-BoldItalic" : bold ? "KaTeX_Main-Bold" : italic ? "KaTeX_Main-Italic" : "KaTeX_Main-Regular"
        let chinese = UIFontDescriptor(fontAttributes: [.family: "Songti SC", .face: bold ? "Bold" : "Regular"])
        let descriptor = UIFontDescriptor(fontAttributes: [.name: name]).addingAttributes([.cascadeList: [chinese]])
        let font = UIFont(descriptor: descriptor, size: scaled)
        paperFonts[key] = font
        return font
    }
    static func paper(_ size: CGFloat, bold: Bool = false, italic: Bool = false) -> Font { Font(paperUI(size, bold: bold, italic: italic)) }
    static func paperMono(_ size: CGFloat) -> Font { .custom("KaTeX_Typewriter-Regular", fixedSize: size * paperScale) }

    /// The bars' fonts (UIKit draws them).
    static func applyAppearance() {
        let ink = UIColor(Theme.ink)
        UINavigationBar.appearance().titleTextAttributes = [.font: sansUI(17, .semibold), .foregroundColor: ink]
        UINavigationBar.appearance().largeTitleTextAttributes = [.font: sansUI(32, .bold), .foregroundColor: ink, .kern: -0.55]
        UISegmentedControl.appearance().selectedSegmentTintColor = UIColor(Theme.card)
        UITextField.appearance(whenContainedInInstancesOf: [UISearchBar.self]).font = sansUI(16)
        UITabBarItem.appearance().setTitleTextAttributes([.font: sansUI(10.5, .medium)], for: .normal)
        UISegmentedControl.appearance().setTitleTextAttributes([.font: sansUI(13.5, .medium)], for: .normal)
        UISegmentedControl.appearance().setTitleTextAttributes([.font: sansUI(13.5, .semibold), .foregroundColor: UIColor(Color.accentColor)], for: .selected)
        UIBarButtonItem.appearance().setTitleTextAttributes([.font: sansUI(16, .medium)], for: .normal)
    }
}

extension Font {
    /// Interface text in the client's typeface at a system text style's size (it follows the reader's text size setting).
    static func ui(_ style: Font.TextStyle, _ weight: Font.Weight? = nil) -> Font {
        let size: CGFloat = switch style {
        case .largeTitle: 34
        case .title: 28
        case .title2: 22
        case .title3: 20
        case .headline, .body: 17
        case .callout: 16
        case .subheadline: 15
        case .footnote: 13
        case .caption: 12
        case .caption2: 11
        default: 17
        }
        let weight = weight ?? (style == .headline ? .semibold : .regular)
        let name: String = switch weight {
        case .medium: "InstrumentSans-Medium"
        case .semibold: "InstrumentSans-SemiBold"
        case .bold, .heavy, .black: "InstrumentSans-Bold"
        default: "InstrumentSans-Regular"
        }
        return .custom(name, size: size, relativeTo: style)
    }
}

/// The client's button: a rounded rectangle with a hairline, filled with the accent when it is the main action.
struct ClientButtonStyle: ButtonStyle {
    var primary = false
    @Environment(\.controlSize) private var controlSize
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let small = controlSize == .small || controlSize == .mini
        let destructive = configuration.role == .destructive
        return configuration.label
            .font(.ui(small ? .footnote : .subheadline, .semibold))
            .padding(.horizontal, small ? 10 : 14)
            .padding(.vertical, small ? 6 : 10)
            .frame(minHeight: small ? 32 : 44)
            .foregroundStyle(primary ? Color.white : destructive ? Theme.red : Theme.ink)
            .background(primary ? (destructive ? Theme.red : Theme.primary) : Theme.card, in: RoundedRectangle(cornerRadius: small ? 9 : 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: small ? 9 : 12, style: .continuous).strokeBorder(primary ? Color.white.opacity(0.08) : destructive ? Theme.red.opacity(0.35) : Theme.line2, lineWidth: 0.75))
            .shadow(color: Theme.shadow.opacity(primary ? 0.10 : 0.035), radius: 3, y: 1)
            .opacity(enabled ? (configuration.isPressed ? 0.7 : 1) : 0.45)
            .contentShape(RoundedRectangle(cornerRadius: small ? 9 : 12, style: .continuous))
    }
}

extension ButtonStyle where Self == ClientButtonStyle {
    static var client: ClientButtonStyle { ClientButtonStyle() }
    static var clientPrimary: ClientButtonStyle { ClientButtonStyle(primary: true) }
}

/// One of the client's icons (lucide; `ios/build-icons.mjs`).
struct ClientIcon: View {
    let name: String
    var size: CGFloat = 20

    init(_ name: String, size: CGFloat = 20) {
        self.name = name
        self.size = size
    }

    var body: some View { Image("Icons/\(name)").resizable().scaledToFit().frame(width: size, height: size) }
}

extension View {
    /// A card of the page: white on paper, with a hairline.
    func card(padding: CGFloat = 14) -> some View {
        self.padding(padding)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.65))
            .shadow(color: Theme.shadow.opacity(0.045), radius: 5, y: 2)
    }
}

/// The client's chip: a short label (a role, a venue, a state) on a rounded rectangle.
struct Chip: View {
    let text: String
    var tint: Color = Theme.ink2

    var body: some View {
        Text(text)
            .font(.ui(.caption, .medium))
            .lineLimit(1)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .foregroundStyle(tint)
            .background(tint == Theme.ink2 ? Theme.paper2 : tint.opacity(0.11), in: Capsule())
    }
}

/// What a failed call says, as an alert on any view.
struct ErrorAlert: ViewModifier {
    @Binding var message: String?

    func body(content: Content) -> some View {
        content.alert(message ?? "", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }
}

extension View {
    func errorAlert(_ message: Binding<String?>) -> some View { modifier(ErrorAlert(message: message)) }
}
