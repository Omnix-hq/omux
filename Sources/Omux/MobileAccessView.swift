import AppKit
import CoreImage.CIFilterBuiltins
import Darwin
import LocalAuthentication
import OmuxSessions
import SwiftUI

struct MobileAccessModeGuide: View {
    var mode: RemoteSessionHost.Access.Mode = .viewOnly

    var body: some View {
        Group {
            switch mode {
            case .viewOnly:
                Text("Read terminal output only. This phone can’t type, upload files or approve commands.")
            case .strict:
                Text("Unlock your phone with biometrics to control terminals. Verify on this Mac every 30 minutes to keep working.")
            case .approve:
                Text("Unlock your phone with biometrics for full terminal control until the timer ends. No repeat Mac checks.")
            }
        }
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
    }
}

struct MobileAccessView: View {
    private typealias Access = RemoteSessionHost.Access
    private enum Section { case pair, phones, tailscale }
    @ViewState private var section = Section.pair

    @Environment(EmbeddedNetwork.self) private var network
    let host: RemoteSessionHost
    let deviceSharing: DesktopDeviceSharing
    let account: BrowserAccount
    let workspaceID: UUID
    @Environment(\.dismiss) private var dismiss
    @AppStorage(EmbeddedNetwork.followKey) private var follow = false
    @AppStorage(TailscaleSession.preference) private var connectTailscale = false
    @ViewState private var selectedAddress: String?
    @ViewState private var addresses: [String] = []
    @ViewState private var copied = false
    @ViewState private var confirmationCode = ""
    @ViewState private var qr: NSImage?
    @ViewState private var currentWorkspaceOnly = true
    @ViewState private var mode = Access.Mode.viewOnly
    @ViewState private var duration = 60
    @ViewState private var customMinutes = "90"
    @ViewState private var agentApprovals = false
    @ViewState private var verifying: UUID?
    @ViewState private var verificationFailed: UUID?

    private var minutes: Int { duration == 0 ? Int(customMinutes) ?? 0 : duration }

    private var modeControls: some View {
        VStack(alignment: .leading, spacing: 10) {
            Toggle("Current Workspace Only", isOn: $currentWorkspaceOnly)
            Picker("Access", selection: $mode) {
                ForEach(Access.Mode.allCases, id: \.self) { option in
                    Text(option.rawValue).tag(option)
                }
            }.pickerStyle(.segmented).labelsHidden().accessibilityLabel("Access mode")
            MobileAccessModeGuide(mode: mode)
            if mode != .viewOnly {
                Picker("Duration", selection: $duration) {
                    Text("15 minutes").tag(15)
                    Text("1 hour").tag(60)
                    Text("8 hours").tag(480)
                    Text("10 hours").tag(600)
                    Text("12 hours").tag(720)
                    Text("Custom…").tag(0)
                }
                if duration == 0 {
                    HStack {
                        TextField("Minutes", text: $customMinutes).frame(width: 75)
                        Text("minutes (1–1,440)").foregroundStyle(.secondary)
                    }
                }
                Toggle("Allow Agent Approvals", isOn: $agentApprovals)
                Text("Allow this phone to approve or deny supported Codex commands. Terminal commands run as you, even with this switch off.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .onChange(of: mode) { _, _ in agentApprovals = false }
    }

    private func pairedPhone(_ device: RemoteSessionHost.Device) -> some View {
        let id = device.id
        let scope = device.access.workspaceID == nil ? "All workspaces" : "One workspace"
        return HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Phone paired \(device.pairedAt.formatted(date: .omitted, time: .shortened))")
                    .fontWeight(.medium)
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    VStack(alignment: .leading, spacing: 6) {
                        if let end = host.sessionEnd(id), let mode = device.access.mode {
                            Text("\(mode.rawValue) · \(scope)").foregroundStyle(.secondary)
                            Text("Ends \(end.formatted(date: .abbreviated, time: .shortened))")
                            if host.needsVerification(id) {
                                Button("Verify on This Mac") { verify(id) }
                                    .buttonStyle(.borderedProminent).disabled(verifying != nil)
                                if verificationFailed == id { Text("Verification failed. Control is paused.") }
                            } else if let check = host.nextCheck(id) {
                                Text("Verify again at \(check.formatted(date: .omitted, time: .shortened))")
                            }
                            Toggle("Allow Agent Approvals", isOn: Binding(
                                get: { host.approvalDevices.contains(id) },
                                set: { host.setCodexApprovals($0, for: id) }
                            ))
                            Button("End Control Now") { host.endTrust(id) }
                        } else {
                            Text("View Only · \(scope)").foregroundStyle(.secondary)
                            if !device.access.readOnly, let mode = device.access.mode {
                                Button("Restart \(mode.rawValue) for \(device.access.minutes) min") {
                                    verify(id, restart: true)
                                }.disabled(verifying != nil || !host.isAvailable)
                                if verificationFailed == id { Text("Control remains off.") }
                            }
                        }
                    }
                }
            }
            Spacer()
            Button("Revoke", role: .destructive) { host.revoke(id) }
        }
    }

    private func verify(_ id: UUID, restart: Bool = false) {
        verifying = id
        verificationFailed = nil
        Task {
            let reason = restart ? "Restart terminal control for this paired phone using its original timer."
                : "Continue Strict Mode for this paired phone for up to 30 minutes."
            let authenticate: @MainActor () async -> Bool = {
                (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) == true
            }
            let verified = restart ? await host.restartControl(id, authenticate: authenticate)
                : await host.verifyOnMac(id, authenticate: authenticate)
            verifying = nil
            if !verified { verificationFailed = id }
        }
    }

    private var address: String {
        if let approved = host.approvedAddress { return approved }
        if let selectedAddress, addresses.contains(selectedAddress) { return selectedAddress }
        return addresses.first ?? ""
    }

    private var pairing: SessionPairing? { host.pairing(for: address) }

    private var accessSettings: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let status = deviceSharing.status, host.enabled {
                Text(status).foregroundStyle(.secondary)
            } else if host.enabled, account.identity != nil {
                Text("Updating your Omnix device list…").foregroundStyle(.secondary)
            }
            if section == .tailscale {
                tailscaleSettings
            } else if host.enabled && section == .phones {
                if host.devices.isEmpty {
                    Text("No paired phones. Choose Pair a Phone to get started.").foregroundStyle(.secondary)
                }
                ForEach(host.devices) { device in
                    pairedPhone(device)
                    Divider()
                }
            } else if host.enabled {
                pairingSettings
            } else {
                Text(account.identity == nil
                     ? "Sign in to Omnix from Account before enabling mobile access."
                     : "Enable Mobile Access to show this Mac on phones signed in to your Omnix account.")
                    .foregroundStyle(.secondary)
                Button("Enable Mobile Access") {
                    refreshAddresses()
                    host.start()
                    section = .pair
                }
                .buttonStyle(.borderedProminent)
            }

            if let error = host.error {
                Text(error).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var pairingSettings: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Invitations expire after two minutes. Confirm the code shown on your phone.")
                .foregroundStyle(.secondary)
            Picker("Network", selection: Binding(get: { address }, set: { selectedAddress = $0 })) {
                if !address.isEmpty, !addresses.contains(address) {
                    Text("Previously selected network is unavailable").tag(address)
                }
                ForEach(addresses, id: \.self) { value in
                    Text("\(value == host.embeddedAddress ? "Built-in Tailscale" : Self.isPrivateTunnelAddress(value) ? "Tailscale" : "Local network") · \(value)").tag(value)
                }
                if addresses.isEmpty { Text("No available network").tag("") }
            }
            .disabled(host.approvedAddress != nil)
            Text(Self.isPrivateTunnelAddress(address)
                 ? "Use Tailscale on both devices to connect from another network."
                 : "This network works on the same Wi-Fi. Choose Tailscale to connect from elsewhere.")
                .font(.caption)
                .foregroundStyle(.secondary)
            if let invitation = host.invitationAccess {
                Text("\(invitation.mode?.rawValue ?? "View Only") · \(invitation.workspaceID == nil ? "All workspaces" : "One workspace")")
                    .fontWeight(.medium)
                if !invitation.readOnly {
                    Text("\(invitation.minutes) minutes · Agent approvals \(invitation.agentApprovals ? "on" : "off")")
                }
            } else {
                modeControls
            }
            if host.starting {
                ProgressView("Creating invitation…").controlSize(.small)
            } else if host.invitationPort == nil {
                Button("Create Invitation") {
                    host.issueInvitation(access: .init(workspaceID: currentWorkspaceOnly ? workspaceID : nil,
                                                       mode: mode, minutes: minutes,
                                                       agentApprovals: agentApprovals), address: address)
                    agentApprovals = false
                }.buttonStyle(.borderedProminent).disabled(!addresses.contains(address) || (mode != .viewOnly && !Access.durationRange.contains(minutes)))
            }
            if host.waitingForApproval {
                TextField("Code shown on your phone", text: $confirmationCode)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { confirm() }
                HStack {
                    Button("Confirm Phone") { confirm() }
                        .buttonStyle(.borderedProminent)
                        .disabled(confirmationCode.utf8.count != 6)
                    Button("Cancel Invitation") { host.cancelInvitation() }
                }
            } else if host.invitationPort != nil {
                HStack(alignment: .center, spacing: 15) {
                    if let qr {
                        Image(nsImage: qr)
                            .interpolation(.none)
                            .resizable()
                            .scaledToFit()
                            .padding(10)
                            .frame(width: 158, height: 158)
                            .background(.white, in: RoundedRectangle(cornerRadius: 6))
                            .accessibilityLabel("Mobile pairing QR code")
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Button(copied ? "Copied" : "Copy Pairing Link") { copyLink() }.disabled(pairing == nil)
                        Button("Cancel Invitation") { host.cancelInvitation() }
                    }
                }
            }
        }
    }

    private var tailscaleSettings: some View {
        VStack(alignment: .leading, spacing: 12) {
            let installed = FileManager.default.isExecutableFile(atPath: "/Applications/Tailscale.app/Contents/MacOS/Tailscale")
            Toggle("Connect installed Tailscale while Omux is open", isOn: $connectTailscale)
                .disabled(!connectTailscale && (!installed || network.running || follow))
            Text(installed ? "Omux disconnects on quit only if it started the connection." : "Install Tailscale on this Mac to use this option.")
                .font(.caption).foregroundStyle(.secondary)
            Toggle("Built-in Tailscale while Omux is open", isOn: $follow)
                .disabled(!follow && (!network.available || connectTailscale || host.approvedAddress != nil))
            Text(network.available ? "Uses a private connection for Omux. Choose before creating an invitation." : "This build does not include the private network helper.")
                .font(.caption).foregroundStyle(.secondary)
            if network.available {
                if !network.status.isEmpty { Text(network.status).font(.caption) }
                if network.running {
                    HStack {
                        if let login = network.login {
                            Link("Sign in to Tailscale…", destination: login)
                        }
                        Button("Stop Built-in Tailscale") { follow = false; network.stop() }
                    }
                } else if host.enabled && !connectTailscale && host.approvedAddress == nil {
                    Button("Start Built-in Tailscale…") { network.start(host) }
                }
            }
            if !installed {
                Link("Set Up Tailscale for Access Away from Home",
                     destination: URL(string: "https://tailscale.com/docs/install/mac")!)
                    .font(.caption)
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Mobile Access").font(.title2.weight(.semibold))
            Picker("Mobile access settings", selection: $section) {
                Text("Pair a Phone").tag(Section.pair)
                Text("Paired Phones (\(host.devices.count))").tag(Section.phones)
                Text("Tailscale").tag(Section.tailscale)
            }
            .labelsHidden().pickerStyle(.segmented)
            .onAppear {
                if host.invitationAccess == nil && host.devices.contains(where: { host.needsVerification($0.id) }) {
                    section = .phones
                }
            }
            .onChange(of: host.devices.count) { old, new in
                if new > old { section = .phones }
                if new == 0 && section == .phones { section = .pair }
            }
            ScrollView {
                accessSettings.padding(.horizontal, 2)
            }
            .frame(height: min(485, (NSScreen.main?.visibleFrame.height ?? 760) - 210))
            Divider()
            HStack {
                if host.enabled {
                    Button("Turn Off Mobile Access") {
                        host.stop()
                    }
                }
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(22)
        .frame(width: 440)
        .task {
            while !Task.isCancelled {
                refreshAddresses()
                try? await Task.sleep(for: .seconds(3))
            }
        }
        .onChange(of: host.embeddedAddress) { _, _ in refreshAddresses() }
        .onChange(of: pairing?.link, initial: true) { _, link in
            qr = link.flatMap(Self.makeQR)
            copied = false
        }
    }

    private func confirm() {
        host.confirmPairing(code: confirmationCode)
        confirmationCode = ""
    }

    private func copyLink() {
        guard let pairing else { return }
        NSPasteboard.general.clearContents()
        copied = NSPasteboard.general.setString(pairing.link, forType: .string)
    }

    private func refreshAddresses() {
        addresses = Self.ipv4Addresses()
        if let embedded = host.embeddedAddress { addresses.insert(embedded, at: 0) }
    }

    static func isPrivateTunnelAddress(_ address: String) -> Bool {
        let numbers = address.split(separator: ".").compactMap { UInt8($0) }
        return numbers.count == 4 && numbers[0] == 100 && (64...127).contains(numbers[1])
    }

    private static func makeQR(_ link: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(link.utf8)
        guard let output = filter.outputImage,
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))
    }

    static func ipv4Addresses() -> [String] {
        var head: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head) == 0, let head else { return [] }
        defer { freeifaddrs(head) }
        var local: [String] = []
        var privateTunnel: [String] = []
        var current: UnsafeMutablePointer<ifaddrs>? = head
        while let entry = current {
            let value = entry.pointee
            current = value.ifa_next
            guard value.ifa_flags & UInt32(IFF_UP) != 0, value.ifa_flags & UInt32(IFF_LOOPBACK) == 0,
                  let address = value.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { continue }
            var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let ip = String(decoding: text.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            let numbers = ip.split(separator: ".").compactMap { UInt8($0) }
            guard numbers.count == 4 else { continue }
            let tunnel = String(cString: value.ifa_name).hasPrefix("utun")
            if tunnel && isPrivateTunnelAddress(ip) {
                privateTunnel.append(ip)
            } else if !tunnel && (numbers[0] == 10
                        || (numbers[0] == 172 && (16...31).contains(numbers[1]))
                        || (numbers[0] == 192 && numbers[1] == 168)) {
                local.append(ip)
            }
        }
        var seen: Set<String> = []
        return (local + privateTunnel).filter { seen.insert($0).inserted }
    }
}
