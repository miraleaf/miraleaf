import SwiftUI
import SafariServices

@main
struct ClipperApp: App {
    var body: some Scene {
        Window("Miraleaf Clipper", id: "setup") {
            SetupView()
        }
        .windowResizability(.contentSize)
        .windowStyle(.hiddenTitleBar)
        .commands { CommandGroup(replacing: .newItem) {} }
    }
}

@MainActor private final class ExtensionStatus: ObservableObject {
    @Published var enabled: Bool?
    @Published var showHelp = false
    private let identifier = (Bundle.main.bundleIdentifier ?? "") + ".Extension"

    func refresh() {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: identifier) { state, _ in
            self.enabled = state?.isEnabled
        }
    }

    func openSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: identifier) { error in
            DispatchQueue.main.async { self.showHelp = error != nil }
        }
    }
}

private struct SetupView: View {
    @Environment(\.scenePhase) private var phase
    @StateObject private var status = ExtensionStatus()
    private var enabled: Bool? { status.enabled }
    private let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true
    private let indigo = Color(red: 0.26, green: 0.28, blue: 0.65)

    private func copy(_ zh: String, _ en: String) -> String { chinese ? zh : en }

    private func instruction(_ icon: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: icon).foregroundStyle(.secondary).frame(width: 20)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(spacing: 14) {
                Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 60, height: 60)
                VStack(alignment: .leading, spacing: 5) {
                    Text("Miraleaf Clipper").font(.title.bold())
                    HStack(spacing: 6) {
                        Circle().fill(enabled == true ? Color.green : Color.secondary).frame(width: 7, height: 7)
                        Text(enabled == true ? copy("已在 Safari 中启用", "Enabled in Safari") :
                            enabled == false ? copy("尚未启用", "Not enabled yet") : copy("在 Safari 中查看扩展状态", "Check extension status in Safari"))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Divider()
            VStack(alignment: .leading, spacing: 14) {
                if enabled != true {
                    instruction("puzzlepiece.extension", copy("在 Safari 的「扩展」设置中勾选 Miraleaf Clipper。", "Enable Miraleaf Clipper in Safari’s Extensions settings."))
                }
                instruction("safari", copy("打开网页，点击 Safari 工具栏的 Miraleaf 图标，连接你的文献库。", "Open a webpage and click Miraleaf in the Safari toolbar to connect your library."))
                instruction("text.quote", copy("选中文字，右键摘录。也可以用工具栏批量收藏页面链接。", "Right-click a passage to save it, or use the toolbar to collect several links at once."))
            }.font(.body).lineSpacing(3)
            if status.showHelp {
                Text(copy("请手动打开 Safari → 设置 → 扩展，查看 Miraleaf Clipper。", "Open Safari → Settings → Extensions and look for Miraleaf Clipper."))
                    .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Button(copy("刷新状态", "Refresh status"), action: status.refresh).buttonStyle(.link)
                Spacer()
                Button(copy("打开 Safari 扩展设置", "Open Safari Extension Settings"), action: status.openSettings)
                    .buttonStyle(.borderedProminent).controlSize(.large).tint(indigo)
                    .keyboardShortcut(.defaultAction)
            }
        }
        .padding(30).frame(width: 460)
        .onAppear(perform: status.refresh)
        .onChange(of: phase) { value in if value == .active { status.refresh() } }
    }
}
