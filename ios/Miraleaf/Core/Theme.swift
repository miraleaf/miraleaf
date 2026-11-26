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

    static let paper = dynamic(0xfbfaf6, 0x121311)
    static let paper2 = dynamic(0xf4f2ec, 0x1b1c19)
    static let card = dynamic(0xffffff, 0x1f201d)
    static let ink = dynamic(0x1c1d1a, 0xecebe6)
    static let ink2 = dynamic(0x4a4c46, 0xb9b8b1)
    static let ink3 = dynamic(0x8a8b84, 0x85867f)
    static let line = dynamic(0xe2ded3, 0x33342f)
    static let line2 = dynamic(0xd3cec1, 0x45463f)
    static let paper3 = dynamic(0xebe8df, 0x262723)
    static let leafSoft = dynamic(0xe8e9f8, 0x2a2c4d)
    static let amber = dynamic(0xb97a12, 0xe0a340)
    static let red = dynamic(0xb23a2e, 0xe5786c)
    static let redSoft = dynamic(0xfbe7e3, 0x40221e)
    static let green = dynamic(0x2f7d3b, 0x79c585)
    static let greenSoft = dynamic(0xe2f3e4, 0x1d3521)

    // MARK: Type — the client's own: Instrument Sans for the interface, Instrument Serif for titles, and for the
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

    /// Titles: a project's name, a paper's title in the library.
    static func display(_ size: CGFloat, italic: Bool = false) -> Font { .custom(italic ? "InstrumentSerif-Italic" : "InstrumentSerif-Regular", fixedSize: size) }
    static func displayUI(_ size: CGFloat) -> UIFont { UIFont(name: "InstrumentSerif-Regular", size: size) ?? .systemFont(ofSize: size) }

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
        UINavigationBar.appearance().largeTitleTextAttributes = [.font: displayUI(36), .foregroundColor: ink]
        UITabBarItem.appearance().setTitleTextAttributes([.font: sansUI(10.5, .medium)], for: .normal)
        UISegmentedControl.appearance().setTitleTextAttributes([.font: sansUI(13.5, .medium)], for: .normal)
        UISegmentedControl.appearance().setTitleTextAttributes([.font: sansUI(13.5, .semibold)], for: .selected)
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
            .font(.ui(small ? .footnote : .subheadline, .medium))
            .padding(.horizontal, small ? 10 : 14)
            .padding(.vertical, small ? 5.5 : 9)
            .foregroundStyle(primary ? Color.white : destructive ? Theme.red : Theme.ink)
            .background(primary ? Color.accentColor : Theme.card, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(primary ? Color.clear : destructive ? Theme.red.opacity(0.35) : Theme.line2, lineWidth: 1))
            .opacity(enabled ? (configuration.isPressed ? 0.7 : 1) : 0.45)
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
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
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.05), radius: 10, y: 4)
    }
}

/// The client's chip: a short label (a role, a venue, a state) on a rounded rectangle.
struct Chip: View {
    let text: String
    var tint: Color = Theme.ink2

    var body: some View {
        Text(text)
            .font(.system(size: 11, weight: .medium, design: .monospaced))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .foregroundStyle(tint)
            .background(tint == Theme.ink2 ? Theme.paper3 : tint.opacity(0.13), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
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
