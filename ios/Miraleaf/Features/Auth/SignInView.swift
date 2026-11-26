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
    @FocusState private var focus: Field?

    private enum Field { case name, email, password, code }

    private var needsCode: Bool { creating && session.config?.signupCode == true }
    private var ready: Bool {
        !email.isEmpty && !password.isEmpty && (!creating || (!name.isEmpty && password.count >= 8 && (!needsCode || !code.isEmpty)))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                VStack(spacing: 12) {
                    Image("Mark").resizable().frame(width: 68, height: 68)
                        .shadow(color: .black.opacity(0.12), radius: 12, y: 6)
                    Text("Miraleaf").font(Theme.display(44))
                    Text("Write papers with AI, together").font(.ui(.subheadline)).foregroundStyle(Theme.ink3)
                }
                .padding(.top, 56)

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
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.line, lineWidth: 0.5))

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

                if session.config?.registration != "closed" {
                    Button(creating ? "I have an account" : "Create account") {
                        withAnimation { creating.toggle(); error = nil }
                    }
                    .font(.ui(.subheadline))
                }

                Button { editingServer = true } label: {
                    Label(URL(string: session.server)?.host ?? session.server, systemImage: "server.rack").font(.ui(.footnote))
                }
                .foregroundStyle(Theme.ink3).padding(.top, 8)
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: 460)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.paper.ignoresSafeArea())
        .sheet(isPresented: $editingServer) { ServerSheet().presentationDetents([.medium]) }
    }

    private func field(_ title: LocalizedStringKey, text: Binding<String>, icon: String, field: Field) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).frame(width: 20).foregroundStyle(Theme.ink3)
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
