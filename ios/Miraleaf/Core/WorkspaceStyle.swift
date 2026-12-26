import SwiftUI

/// Keep native navigation, keyboard avoidance, row actions and accessibility. Share the
/// desktop canvas, spacing and type across lists, settings and modal editors.
extension View {
    func workspaceList(spacing: CGFloat = 16) -> some View {
        self.scrollContentBackground(.hidden)
            .listSectionSpacing(spacing)
            .environment(\.defaultMinListRowHeight, 48)
            .background(Theme.paper.ignoresSafeArea())
            .font(.ui(.callout))
            .scrollDismissesKeyboard(.interactively)
    }

    func workspaceForm() -> some View {
        self.workspaceList(spacing: 20)
            .headerProminence(.increased)
            .textCase(nil)
    }

    func sheetCanvas() -> some View {
        self.background(Theme.paper.ignoresSafeArea())
            .presentationBackground(Theme.paper)
            .font(.ui(.callout))
    }
}

/// A symbol and its colour always describe the same kind of object.
struct SymbolTile: View {
    let icon: String
    var color: Color = .accentColor
    var size: CGFloat = 38
    var body: some View {
        Image(systemName: icon)
            .font(.system(size: size * 0.47, weight: .medium))
            .symbolRenderingMode(.hierarchical)
            .foregroundStyle(color)
            .frame(width: size, height: size)
            .background(color.opacity(0.105), in: RoundedRectangle(cornerRadius: size * 0.31, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct SectionLabel: View {
    let title: LocalizedStringKey
    var count: Int? = nil
    var body: some View {
        HStack(spacing: 7) {
            Text(title).font(.ui(.headline)).foregroundStyle(Theme.ink)
            if let count {
                Text(count.formatted()).font(.ui(.footnote, .semibold)).monospacedDigit()
                    .foregroundStyle(Theme.ink3)
            }
        }
        .textCase(nil).frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }
}

/// Original stationery motif built from the shapes and colours of the Miraleaf mark.
struct ManuscriptArt: View {
    var size: CGFloat = 92
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.09, style: .continuous)
                .fill(Color.accentColor.opacity(0.17))
                .frame(width: size * 0.68, height: size * 0.88)
                .rotationEffect(.degrees(-13)).offset(x: -size * 0.12)
            VStack(alignment: .leading, spacing: size * 0.054) {
                HStack(spacing: size * 0.055) {
                    Image("Mark").resizable().frame(width: size * 0.185, height: size * 0.185)
                    Capsule().fill(Color.accentColor.opacity(0.75)).frame(width: size * 0.24, height: size * 0.05)
                }.padding(.bottom, size * 0.045)
                ForEach([0.49, 0.43, 0.48, 0.32].indices, id: \.self) { index in
                    Capsule().fill(index == 3 ? Theme.amber.opacity(0.6) : Theme.ink3.opacity(0.32))
                        .frame(width: size * [0.49, 0.43, 0.48, 0.32][index], height: size * 0.035)
                }
            }
            .frame(width: size * 0.71, height: size * 0.9)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: size * 0.085, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: size * 0.085, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.65))
            .shadow(color: Theme.shadow.opacity(0.12), radius: size * 0.08, y: size * 0.045)
            .rotationEffect(.degrees(8)).offset(x: size * 0.07)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct WorkspaceEmpty<Actions: View>: View {
    let title: LocalizedStringKey
    let detail: String
    let icon: String
    @ViewBuilder var actions: Actions

    var body: some View {
        VStack(spacing: 12) {
            SymbolTile(icon: icon, size: 60).padding(.bottom, 4)
            Text(title).font(.ui(.title3, .semibold)).foregroundStyle(Theme.ink)
            if !detail.isEmpty {
                Text(detail).font(.ui(.subheadline)).foregroundStyle(Theme.ink2).lineSpacing(3)
            }
            actions.padding(.top, 6)
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24).padding(.vertical, 30)
        .frame(maxWidth: 450).frame(maxWidth: .infinity)
    }
}

/// The same press treatment for document tiles and capture tools. Respect Reduce Motion.
struct TilePress: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.77 : 1)
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.982 : 1)
            .animation(reduceMotion ? nil : .snappy(duration: 0.17), value: configuration.isPressed)
    }
}
