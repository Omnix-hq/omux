import CryptoKit
import Foundation

public struct CommandPermissionReview: Codable, Equatable, Sendable {
    private static let tokenKey = SymmetricKey(size: .bits256)
    public let summary: String
    public let token: Data

    public struct Prompt: Equatable, Sendable {
        public let review: CommandPermissionReview
        public let command: String
        let denial: Data
    }

    static func current(in lines: [String]) -> Prompt? {
        let visible = lines.map { $0.trimmingCharacters(in: .whitespaces) }
        guard let heading = visible.lastIndex(of: "Would you like to run the following command?"),
              let end = visible[heading...].firstIndex(where: { $0.hasPrefix("Press enter to confirm or esc to cancel") }) else { return nil }
        let prompt = visible[heading...end]
        guard let start = prompt.firstIndex(where: { $0.hasPrefix("$ ") }),
              let choice = prompt.firstIndex(where: { $0.range(of: #"^[›>]?\s*\d+\. Yes, proceed \(y\)$"#, options: .regularExpression) != nil }),
              start < choice, visible[(end + 1)...].allSatisfy(\.isEmpty) else { return nil }
        let denial: Data
        let options = prompt[choice...]
        if options.contains(where: {
            $0.range(of: #"^[›>]?\s*\d+\. No, continue without running it \(n\)$"#, options: .regularExpression) != nil
        }) {
            denial = Data("n".utf8)
        } else if options.contains(where: {
            $0.range(of: #"^[›>]?\s*\d+\. No, and tell Codex what to do differently \(esc\)$"#, options: .regularExpression) != nil
        }) {
            denial = Data([0x1b])
        } else {
            return nil
        }
        // Keep the displayed command separate from list replies and push notifications.
        var rows = Array(lines[start..<choice])
        guard let marker = rows[0].range(of: "$ ") else { return nil }
        rows[0] = String(rows[0][marker.upperBound...])
        while rows.last?.trimmingCharacters(in: .whitespaces).isEmpty == true { rows.removeLast() }
        let command = rows.joined(separator: "\n")
        guard !command.isEmpty, command.utf8.count <= 65_536 else { return nil }
        let review = CommandPermissionReview(summary: explain(command), token: Data(HMAC<SHA256>.authenticationCode(
            for: Data(lines[heading...end].joined(separator: "\n").utf8), using: tokenKey)))
        return Prompt(review: review, command: command, denial: denial)
    }

    private static let rules: [String: String] = {
        guard let url = Bundle.main.url(forResource: "CommandRules", withExtension: "json")
                ?? Bundle.module.url(forResource: "CommandRules", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }()

    // Describe visible operations only. Never evaluate shell text or infer safety.
    public static func explain(_ text: String) -> String {
        var command = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if command.hasPrefix("$ ") { command.removeFirst(2) }
        // Only unwrap a literal script with a single pair of quotes. Never run it.
        if let wrapper = command.range(of: #"^(?:rtk\s+(?:proxy\s+)?)?(?:/bin/)?(?:bash|sh|zsh)\s+-l?c\s+"#, options: .regularExpression) {
            let payload = command[wrapper.upperBound...]
            if let quote = payload.first, quote == "'" || quote == "\"", payload.count >= 2,
               payload.last == quote, !payload.dropFirst().dropLast().contains(quote) {
                return "Runs a shell script. These are the visible steps.\n\n" +
                    describe(String(payload.dropFirst().dropLast()))
            }
        }
        return describe(command)
    }

    private static func describe(_ command: String) -> String {
        var notes: [String] = []
        func add(_ note: String) { if !notes.contains(note) { notes.append(note) } }
        var complex = false, redirect = false, pipe = false
        var quote: Character?, escaped = false, current = ""
        var parts: [String] = []
        // Mask quoted and escaped arguments before recognizing shell separators.
        for char in command {
            if escaped { escaped = false; current.append("_"); continue }
            if char == "\\" && quote != "'" {
                escaped = true; complex = true; current.append("_"); continue
            }
            if let open = quote {
                if char == open { quote = nil }
                continue
            }
            if "'\"\u{60}".contains(char) {
                quote = char; current.append("_"); complex = true; continue
            }
            if "$()\n<".contains(char) { complex = true }
            if char == ">" { redirect = true }
            if char == "|" { pipe = true }
            if ";&|\n".contains(char) {
                if !current.allSatisfy(\.isWhitespace) { parts.append(current) }
                current = ""
                if parts.count > 6 { break }
            } else { current.append(char) }
        }
        if !current.allSatisfy(\.isWhitespace) { parts.append(current) }
        for part in parts.prefix(6) {
            var words = part.split(whereSeparator: \.isWhitespace)[...]
            if words.first == "rtk" {
                words = words.dropFirst()
                if words.first == "proxy" { words = words.dropFirst() }
            }
            if words.first == "sudo" {
                add("Requests administrator privileges.")
                words = words.dropFirst()
            }
            if words.first == "env" { words = words.dropFirst() }
            while let word = words.first, word.range(of: #"^[A-Za-z_][A-Za-z0-9_]*="#, options: .regularExpression) != nil {
                complex = true
                words = words.dropFirst()
            }
            guard let first = words.first else { complex = true; continue }
            if first == "git" && words.dropFirst().first == "-C", words.count >= 4 {
                add("Uses a different Git working folder.")
                words = [first] + words.dropFirst(3)
            }
            var tool = String(first)
            if tool == "python3" { tool = "python" }
            if tool == "sh" || tool == "zsh" { tool = "bash" }
            if tool == "./gradlew" { tool = "gradlew" }
            if tool == "pnpm" || tool == "yarn" { tool = "npm" }
            let verb = String(words.dropFirst().first ?? "")
            if verb == "push" && tool == "git" && words.contains(where: { $0.hasPrefix("--force") || $0 == "-f" }) {
                add("A forced push can overwrite remote history.")
            }
            if tool == "git" && verb == "reset" && words.contains("--hard") {
                add("A hard reset discards local changes to tracked files.")
            }
            if tool == "find" && words.contains("-delete") { add("Deletes matching files.") }
            if let note = rules[tool + " " + verb] ?? rules[tool] { add(note) }
            else { add("An operation could not be identified. Check the command before deciding.") }
        }
        if redirect { add("Output may be written to a file, replacing existing contents.") }
        if pipe && !command.contains("||") { add("Output can become input to another command.") }
        if complex || parts.count > 6 || command.contains("…") || command.contains("...") {
            add("Partial explanation. Quoting, code or wrapped lines can change what runs. Check the full prompt.")
        } else if parts.count > 1 {
            add("Which steps run can depend on earlier results.")
        }
        return notes.isEmpty ? "Check the original command. Its effects are unknown." : notes.joined(separator: "\n\n")
    }
}
