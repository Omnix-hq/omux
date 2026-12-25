import AppKit
@preconcurrency import SwiftTerm

struct TerminalProfile: Codable, Equatable {
    var name: String?
    var colors: [Int: UInt32] = [:]
    var foreground: UInt32?
    var background: UInt32?
    var cursor: UInt32?
    var selection: UInt32?
    var fontName: String?
    var fontSize: Int?

    var hasAppearance: Bool {
        !colors.isEmpty || foreground != nil || background != nil || cursor != nil
            || selection != nil || fontName != nil || fontSize != nil
    }

    static func stored(_ json: String) -> TerminalProfile {
        let data = Data(json.utf8)
        if let profile = try? JSONDecoder().decode(Self.self, from: data) { return profile }
        return TerminalProfile(colors: (try? JSONDecoder().decode([Int: UInt32].self, from: data)) ?? [:])
    }

    static func load(name: String, extension fileExtension: String, data: Data) throws -> TerminalProfile {
        let appearance: TerminalProfile
        switch fileExtension.lowercased() {
        case "terminal":
            appearance = try appleProfile(data)
        case "itermcolors":
            appearance = try iTermProfile(data)
        default:
            appearance = ghosttyProfile(String(decoding: data, as: UTF8.self))
        }
        var profile = appearance
        profile.name = String(name.prefix(100))
        return profile
    }

    private static func ghosttyProfile(_ configuration: String) -> TerminalProfile {
        var profile = TerminalProfile()
        for line in configuration.split(whereSeparator: \.isNewline) {
            let fields = line.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            guard fields.count == 2 else { continue }
            let value = fields[1].trimmingCharacters(in: CharacterSet(charactersIn: "\""))
            switch fields[0] {
            case "palette":
                let entry = value.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                if entry.count == 2, let index = Int(entry[0]), (0..<256).contains(index), let color = hex(entry[1]) {
                    profile.colors[index] = color
                }
            case "foreground": profile.foreground = hex(value)
            case "background": profile.background = hex(value)
            case "cursor-color": profile.cursor = hex(value)
            case "selection-background": profile.selection = hex(value)
            case "font-family": profile.fontName = fontName(value)
            case "font-size": profile.fontSize = ptSize(Double(value))
            default: break
            }
        }
        return profile
    }

    private static func appleProfile(_ data: Data) throws -> TerminalProfile {
        let plist = try PropertyListSerialization.propertyList(from: data, format: nil)
        guard let settings = plist as? [String: Any] else { return TerminalProfile() }
        func color(_ key: String) -> UInt32? {
            guard let archive = settings[key] as? Data, archive.count <= 24_576,
                  let color = try? NSKeyedUnarchiver.unarchivedObject(ofClass: NSColor.self, from: archive) else { return nil }
            return rgb(color)
        }
        let names = ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"]
        var ansi: [Int: UInt32] = [:]
        for index in 0..<16 {
            ansi[index] = color("ANSI\(index >= 8 ? "Bright" : "")\(names[index % 8])Color")
        }
        let font = (settings["Font"] as? Data).flatMap { archive in
            guard archive.count <= 32_768 else { return nil as NSFont? }
            return try? NSKeyedUnarchiver.unarchivedObject(ofClass: NSFont.self, from: archive)
        }
        return TerminalProfile(colors: ansi, foreground: color("TextColor"), background: color("BackgroundColor"),
                               cursor: color("CursorColor"), selection: color("SelectionColor"),
                               fontName: font.flatMap { fontName($0.fontName) }, fontSize: ptSize(font.map { Double($0.pointSize) }))
    }

    private static func iTermProfile(_ data: Data) throws -> TerminalProfile {
        let plist = try PropertyListSerialization.propertyList(from: data, format: nil)
        guard let settings = plist as? [String: Any] else { return TerminalProfile() }
        func color(_ key: String) -> UInt32? {
            guard let entry = settings[key] as? [String: Any],
                  let red = component("Red", in: entry), let green = component("Green", in: entry),
                  let blue = component("Blue", in: entry) else { return nil }
            let space = entry["Color Space"] as? String
            return rgb(space == "P3" ? NSColor(displayP3Red: red, green: green, blue: blue, alpha: 1)
                : NSColor(srgbRed: red, green: green, blue: blue, alpha: 1))
        }
        var ansi: [Int: UInt32] = [:]
        for index in 0..<16 { ansi[index] = color("Ansi \(index) Color") }
        return TerminalProfile(colors: ansi, foreground: color("Foreground Color"), background: color("Background Color"),
                               cursor: color("Cursor Color"), selection: color("Selection Color"))
    }

    private static func component(_ name: String, in color: [String: Any]) -> CGFloat? {
        guard let value = color["\(name) Component"] as? Double, (0...1).contains(value) else { return nil }
        return value
    }

    private static func hex(_ value: String) -> UInt32? {
        let digits = value.hasPrefix("#") ? String(value.dropFirst()) : value
        return digits.utf8.count == 6 ? UInt32(digits, radix: 16) : nil
    }

    private static func rgb(_ color: NSColor) -> UInt32? {
        guard let color = color.usingColorSpace(.sRGB) else { return nil }
        let components = [color.redComponent, color.greenComponent, color.blueComponent]
        guard components.allSatisfy(\.isFinite) else { return nil }
        return components.reduce(0) { ($0 << 8) | UInt32((min(1, max(0, $1)) * 255).rounded()) }
    }

    private static func fontName(_ value: String) -> String? {
        guard !value.isEmpty, value.utf8.count <= 160, NSFont(name: value, size: 13)?.isFixedPitch == true else { return nil }
        return value
    }

    private static func ptSize(_ value: Double?) -> Int? {
        guard let value, (9...26).contains(value) else { return nil }
        return Int(value.rounded())
    }

    func font(at size: Int) -> NSFont {
        let size = CGFloat(size)
        let custom = fontName.flatMap { NSFont(name: $0, size: size) }
        if let custom, custom.isFixedPitch { return custom }
        return .monospacedSystemFont(ofSize: size, weight: .regular)
    }

    func applyColors(to terminal: TerminalView) {
        func native(_ color: UInt32?) -> NSColor? {
            guard let color, color <= 0xff_ffff else { return nil }
            return NSColor(srgbRed: CGFloat((color >> 16) & 0xff) / 255,
                           green: CGFloat((color >> 8) & 0xff) / 255, blue: CGFloat(color & 0xff) / 255, alpha: 1)
        }
        terminal.nativeBackgroundColor = native(background) ?? Palette.terminalNative
        terminal.nativeForegroundColor = native(foreground) ?? Palette.terminalText
        terminal.caretColor = native(cursor) ?? terminal.nativeForegroundColor
        terminal.caretTextColor = terminal.nativeBackgroundColor
        let highlight = native(selection) ?? NSColor(srgbRed: 0.14, green: 0.34, blue: 0.60, alpha: 1)
        terminal.selectedTextBackgroundColor = highlight
        // Choose the higher-contrast ink for both imported themes and the default highlight.
        func linear(_ channel: CGFloat) -> CGFloat {
            channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
        }
        let luminance = 0.2126 * linear(highlight.redComponent) + 0.7152 * linear(highlight.greenComponent)
            + 0.0722 * linear(highlight.blueComponent)
        terminal.selectedTextForegroundColor = luminance > 0.179 ? .black : .white

        var ansi = SwiftTerm.Color.terminalAppColors
        for (index, rgb) in colors where ansi.indices.contains(index) && rgb <= 0xff_ffff {
            ansi[index] = SwiftTerm.Color(red8: UInt16((rgb >> 16) & 0xff), green8: UInt16((rgb >> 8) & 0xff),
                                         blue8: UInt16(rgb & 0xff))
        }
        terminal.installColors(ansi)
        let extended = colors.sorted { $0.key < $1.key }.compactMap { index, rgb -> String? in
            guard (16..<256).contains(index), rgb <= 0xff_ffff else { return nil }
            return "\(index);\(String(format: "#%06x", rgb))"
        }
        for entry in extended { terminal.feed(text: "\u{1b}]4;\(entry)\u{7}") }
    }
}
