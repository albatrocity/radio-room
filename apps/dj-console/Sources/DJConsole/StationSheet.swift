import SwiftUI

struct StationSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State var address: String
    @State private var password = ""
    @State private var hasPassword = false
    @State private var error = ""

    private var station: StationAddress? { StationAddress(address) }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section {
                    TextField("Address", text: $address, prompt: Text("radio.example.com:8000"))
                    SecureField("Password", text: $password, prompt: Text(hasPassword ? "Saved" : "Source password"))
                } header: {
                    Text("Shoutcast Station")
                } footer: {
                    Footnote("The server, port, and source password of your Shoutcast station. The password is kept in this Mac's Keychain.")
                }
                if !error.isEmpty { Warning(error) }
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button("Cancel", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Save", action: save)
                    .keyboardShortcut(.defaultAction)
                    .disabled(station == nil || (password.isEmpty && !hasPassword))
            }
            .padding()
        }
        .frame(width: 460, height: 270)
        .task(id: station) {
            // Another station has another password.
            hasPassword = station.flatMap { try? model.passwords.password(for: $0) } != nil
        }
    }

    private func save() {
        guard let station else { return }
        do {
            try model.saveStation(station, password: password)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
