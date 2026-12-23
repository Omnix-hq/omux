import Foundation

/// Keeps a Tailscale connection initiated by Omux tied to this app process.
@MainActor
final class TailscaleSession {
    static let preference = "ConnectTailscaleWhileOpen"
    private var helper: Process?
    private var lifetime: FileHandle?

    func update(enabled: Bool) {
        if !enabled {
            stop()
            return
        }
        guard helper?.isRunning != true else { return }

        let executable = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
        guard FileManager.default.isExecutableFile(atPath: executable) else { return }
        let pipe = Pipe()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", Self.monitor, "omux-tailscale", executable]
        process.standardInput = pipe
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            try? pipe.fileHandleForReading.close()
            helper = process
            lifetime = pipe.fileHandleForWriting
        } catch {
            try? pipe.fileHandleForWriting.close()
        }
    }

    func stop() {
        try? lifetime?.close()
        lifetime = nil
    }

    // The pipe reaches EOF even if macOS terminates Omux before its quit handler.
    private static let monitor = #"""
        export TAILSCALE_BE_CLI=1
        tool="$1"
        state=$("$tool" status --json --peers=false | /usr/bin/plutil -extract BackendState raw -o - -)
        [ "$state" = Stopped ] || exit 0
        "$tool" up --timeout=10s < /dev/null || exit 1
        trap '"$tool" down' 0
        /bin/cat >/dev/null
        """#
}
