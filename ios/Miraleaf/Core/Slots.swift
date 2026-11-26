import SwiftUI

/// Places where a deployment adds to the app without the app naming it, as `web/src/plugins.js` does for the
/// web app: what is in `ios/Miraleaf/Hosted/` (not part of the community edition) fills them when the app starts.
@MainActor
enum Slots {
    /// The plan section of the Account page, in place of the plain line.
    static var accountPlan: ((Session) -> AnyView)?

    /// Asks the plugin, if one is built in, to fill the slots. It is found by name, so nothing here refers to it.
    static func install() {
        guard let plugin = NSClassFromString("MiraleafHostedPlugin") as? NSObject.Type else { return }
        _ = plugin.perform(NSSelectorFromString("install"))
    }
}
