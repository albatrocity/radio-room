import CoreImage.CIFilterBuiltins
import SwiftUI
import SystemConfiguration

/// Turns on the page that other devices play the soundboard from, and says how to open it.
struct BoardRemoteView: View {
    let remote: Board.Remote
    let turn: (Bool) -> Void
    @State private var addresses = RemoteAddresses()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Toggle("Play from other devices", isOn: Binding(get: { remote.on }, set: turn))
                .toggleStyle(.switch)
                .font(.headline)
            Text("Anyone on your network who opens the page can play these sounds, also on air. They cannot change the board or the mixer.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if remote.on {
                Divider()
                if let problem = remote.problem {
                    Warning(problem)
                } else if let best = addresses.links(port: remote.port).first {
                    HStack(alignment: .top, spacing: 14) {
                        if let code = Self.qrCode(best) {
                            Image(nsImage: code)
                                .interpolation(.none)
                                .resizable()
                                .frame(width: 120, height: 120)
                                .accessibilityLabel("QR code for \(best)")
                        }
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Scan this, or open an address on the same network:")
                                .fixedSize(horizontal: false, vertical: true)
                            ForEach(addresses.links(port: remote.port), id: \.self) { link in
                                HStack {
                                    if let url = URL(string: link) { Link(link, destination: url) }
                                    Button("Copy", systemImage: "doc.on.doc") {
                                        NSPasteboard.general.clearContents()
                                        NSPasteboard.general.setString(link, forType: .string)
                                    }
                                    .labelStyle(.iconOnly)
                                    .buttonStyle(.borderless)
                                    .help("Copy")
                                }
                            }
                        }
                    }
                } else {
                    Warning("This Mac is not on a network.")
                }
            }
        }
        .padding()
        .frame(width: 440)
        // The Mac can join another network while this is open.
        .task {
            while !Task.isCancelled {
                addresses = .current()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    static func qrCode(_ text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        // Phones need a white margin to find the code in dark mode.
        guard let code = filter.outputImage else { return nil }
        let image = code.composited(over: CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -3, dy: -3)))
        let rep = NSCIImageRep(ciImage: image)
        let result = NSImage(size: rep.size)
        result.addRepresentation(rep)
        return result
    }
}

/// Where other devices find this Mac.
struct RemoteAddresses: Equatable {
    /// IPv4, the main connection first.
    var numbers: [String] = []
    /// Stays the same on every network, but some Android phones cannot look it up.
    var name: String?

    func links(port: Int) -> [String] {
        (numbers.prefix(1) + [name].compactMap { $0 }).map { "http://\($0):\(port)/soundboard" }
    }

    static func current() -> RemoteAddresses {
        var found: [(device: String, address: String)] = []
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0 else { return RemoteAddresses() }
        defer { freeifaddrs(list) }
        for item in sequence(first: list, next: { $0?.pointee.ifa_next }) {
            guard let item = item?.pointee, let address = item.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { continue }
            let device = String(cString: item.ifa_name)
            // Wi-Fi, Ethernet, and Internet Sharing. Not VPNs, which other devices here cannot reach.
            guard device.hasPrefix("en") || device.hasPrefix("bridge"), item.ifa_flags & UInt32(IFF_UP) != 0 else { continue }
            var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let number = String(cString: text)
            // Made up by the Mac when nothing gave it an address.
            if !number.hasPrefix("169.254.") { found.append((device, number)) }
        }
        let main = SCDynamicStoreCopyValue(nil, "State:/Network/Global/IPv4" as CFString)?["PrimaryInterface"] as? String
        let numbers = found.filter { $0.device == main } + found.filter { $0.device != main }
        let name = SCDynamicStoreCopyLocalHostName(nil).map { "\($0 as String).local" }
        return RemoteAddresses(numbers: numbers.map(\.address), name: numbers.isEmpty ? nil : name)
    }
}
