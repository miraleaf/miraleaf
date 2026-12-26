import SwiftUI

/// Sign in, or make an account (with the code the server mails where it sends mail). The server's
/// address is the hosted service unless another is entered, as in the desktop app.
struct SignInView: View {
    @Environment(Session.self) private var session
    @State private var creating = false
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var code = ""
    @State private var codeSent = false
    @State private var busy = false
    @State private var error: String?
    @State private var editingServer = false
    @State private var recovering = false
    @FocusState private var focus: Field?

    private enum Field { case name, email, password, code }

    private var needsCode: Bool { creating && session.config?.signupCode == true }
    private var ready: Bool {
        !email.isEmpty && !password.isEmpty && (!creating || (!name.isEmpty && password.count >= 8 && (!needsCode || !code.isEmpty)))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                VStack(spacing: 8) {
                    Image("Mark").resizable().frame(width: 66, height: 66)
                        .shadow(color: Theme.primary.opacity(0.16), radius: 15, y: 7).padding(.bottom, 6)
                    Text("Miraleaf").font(Theme.display(46)).foregroundStyle(Theme.ink)
                    Text("An open-source, self-hostable research workspace to follow new papers, manage references, and write LaTeX together with AI.")
                        .font(.ui(.subheadline)).foregroundStyle(Theme.ink3).multilineTextAlignment(.center)
                }
                .padding(.top, creating ? 28 : 58).padding(.bottom, 12)

                VStack(spacing: 0) {
                    if creating {
                        field("Name", text: $name, icon: "person", field: .name).textContentType(.name)
                        Divider().padding(.leading, 46)
                    }
                    field("Email", text: $email, icon: "envelope", field: .email)
                        .textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Divider().padding(.leading, 46)
                    HStack(spacing: 12) {
                        Image(systemName: "lock").frame(width: 20).foregroundStyle(Theme.ink3)
                        SecureField(creating ? "Password (8+ characters)" : "Password", text: $password)
                            .textContentType(creating ? .newPassword : .password).focused($focus, equals: .password)
                            .submitLabel(.go).onSubmit { if ready { submit() } }
                    }
                    .padding(14)
                    if needsCode {
                        Divider().padding(.leading, 46)
                        HStack(spacing: 12) {
                            Image(systemName: "number").frame(width: 20).foregroundStyle(Theme.ink3)
                            TextField("Code", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode).focused($focus, equals: .code)
                            Button(codeSent ? "Send again" : "Send code") { sendCode() }
                                .font(.ui(.subheadline, .medium)).disabled(email.isEmpty || busy)
                        }
                        .padding(14)
                    }
                }
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(focus == nil ? Theme.line : Color.accentColor.opacity(0.65), lineWidth: 1))
                .shadow(color: Theme.shadow.opacity(0.055), radius: 12, y: 4)

                if let error {
                    Label(error, systemImage: "exclamationmark.circle").font(.ui(.footnote)).foregroundStyle(Theme.red).frame(maxWidth: .infinity, alignment: .leading)
                }

                Button(action: submit) {
                    ZStack {
                        Text(creating ? "Create account" : "Sign in").font(.ui(.headline)).opacity(busy ? 0 : 1)
                        if busy { ProgressView().tint(.white) }
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.clientPrimary).disabled(!ready || busy)

                if !creating {
                    Button("Forgot password?") {
                        error = nil
                        if session.config?.passwordReset == true { password = ""; recovering = true }
                        else { error = String(localized: "Email reset is unavailable. Contact your administrator.") }
                    }
                    .font(.ui(.subheadline)).disabled(busy)
                }

                if session.config?.registration == "open" {
                    Button(creating ? "I have an account" : "Create account") {
                        withAnimation { creating.toggle(); password = ""; code = ""; codeSent = false; error = nil }
                    }
                    .font(.ui(.subheadline)).disabled(busy)
                }

                Button { editingServer = true } label: {
                    Label(URL(string: session.server)?.host ?? session.server, systemImage: "server.rack").font(.ui(.footnote))
                }
                .foregroundStyle(Theme.ink3).padding(.top, 8).disabled(busy)
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: 460)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(RadialGradient(colors: [Theme.leafSoft, Theme.paper], center: .top,
                                   startRadius: 20, endRadius: 440).ignoresSafeArea())
        .sheet(isPresented: $editingServer) { ServerSheet().presentationDetents([.medium]) }
        .sheet(isPresented: $recovering) { PasswordForm(recoveryEmail: email) { email = $0 } }
        .onChange(of: session.server) { creating = false; password = ""; code = ""; codeSent = false; error = nil }
        .onChange(of: email) { code = ""; codeSent = false }
    }

    private func field(_ title: LocalizedStringKey, text: Binding<String>, icon: String, field: Field) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 20).foregroundStyle(focus == field ? Color.accentColor : Theme.ink3)
            TextField(title, text: text).focused($focus, equals: field).submitLabel(.next)
                .onSubmit { focus = field == .name ? .email : .password }
        }
        .padding(14)
    }

    private func submit() {
        focus = nil
        run {
            if creating { try await session.signUp(name: name.trimmingCharacters(in: .whitespaces), email: email, password: password, code: code) }
            else { try await session.signIn(email: email, password: password) }
        }
    }

    private func sendCode() {
        run {
            try await session.sendSignupCode(email: email)
            codeSent = true
            focus = .code
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            do { try await work() } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// The address of the server the app talks to.
struct ServerSheet: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("miraleaf.example.org", text: $address)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                } footer: {
                    if let error { Text(error).foregroundStyle(Theme.red) }
                }
                if session.server != Session.defaultServer {
                    Button("Use miraleaf.lunemira.com") { address = Session.defaultServer; connect() }
                }
            }
            .workspaceForm()
            .navigationTitle("Server")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else { Button("Connect") { connect() }.disabled(address.isEmpty) }
                }
            }
            .onAppear { address = session.server }
        }
    }

    private func connect() {
        busy = true
        error = nil
        Task {
            do { try await session.useServer(address); dismiss() } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// Recovery proves mailbox ownership. A signed-in change requires the current password instead.
struct PasswordForm: View {
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    private let recovered: ((String) -> Void)?
    @State private var email: String
    @State private var code = ""
    @State private var current = ""
    @State private var next = ""
    @State private var confirmation = ""
    @State private var busy = false
    @State private var sent = false
    @State private var wait = 0
    @State private var error: String?
    @State private var done = false

    init(recoveryEmail: String = "", recovered: ((String) -> Void)? = nil) {
        _email = State(initialValue: recoveryEmail)
        self.recovered = recovered
    }

    private var recovering: Bool { recovered != nil }
    private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool {
        let valid = (8...200).contains(next.utf16.count) && !confirmation.isEmpty
        return valid && (recovering ? !address.isEmpty && code.count == 8 : !current.isEmpty)
    }

    var body: some View {
        NavigationStack {
            Form {
                if recovering {
                    Section {
                        TextField("Email", text: $email)
                            .textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .onChange(of: email) { code = ""; sent = false; wait = 0; error = nil }
                        HStack {
                            TextField("8-digit reset code", text: $code)
                                .keyboardType(.numberPad).textContentType(.oneTimeCode)
                            Button(sent ? "Send again" : "Send code") { sendCode() }
                                .disabled(address.isEmpty || wait > 0)
                        }
                    } footer: {
                        if sent {
                            Text("If your account is active and verified, check your email for a code. It expires in 10 minutes.")
                        }
                    }
                }
                Section {
                    if !recovering { SecureField("Current password", text: $current).textContentType(.password) }
                    SecureField("New password (8+ characters)", text: $next).textContentType(.newPassword)
                    SecureField("Confirm new password", text: $confirmation).textContentType(.newPassword)
                } footer: {
                    if recovering { Text("Resetting signs you out on all devices and revokes your access tokens.") }
                }
                if let error { Text(error).foregroundStyle(Theme.red) }
                if busy { ProgressView() }
                else { Button(recovering ? "Reset password" : "Change password") { submit() }.disabled(!ready) }
            }
            .workspaceForm()
            .disabled(busy)
            .navigationTitle(recovering ? "Reset password" : "Change password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) } }
            .interactiveDismissDisabled(busy)
            .alert("Password updated", isPresented: $done) {
                Button("OK") { dismiss() }
            } message: {
                if recovering { Text("Sign in with your new password.") }
            }
            .task(id: wait) {
                if wait > 0 {
                    try? await Task.sleep(for: .seconds(1))
                    if !Task.isCancelled { wait -= 1 }
                }
            }
        }
    }

    private func sendCode() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await session.sendResetCode(email: address)
                sent = true
                code = ""
                wait = 60
            } catch { self.error = error.localizedDescription }
        }
    }

    private func submit() {
        guard next == confirmation else {
            error = String(localized: "The new passwords do not match.")
            return
        }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                if let recovered {
                    try await session.resetPassword(email: address, code: code, password: next)
                    recovered(address)
                } else {
                    try await session.changePassword(current: current, next: next)
                }
                current = ""; next = ""; confirmation = ""; code = ""
                done = true
            } catch { self.error = error.localizedDescription }
        }
    }
}
