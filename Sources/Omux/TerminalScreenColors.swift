import AppKit
import OmuxSessions
@preconcurrency import SwiftTerm

enum TerminalScreenColors {
    private struct Paint: Equatable {
        var foreground: UInt32?
        var background: UInt32?
        var style: UInt8?
    }

    private static let ansi: [UInt32] = SwiftTerm.Color.terminalAppColors.map {
        rgb($0.red >> 8, $0.green >> 8, $0.blue >> 8)
    }

    private static func dimmed(_ ink: UInt32, over paper: UInt32) -> UInt32 {
        var result: UInt32 = 0
        for shift in [16, 8, 0] {
            let foreground = (ink >> shift) & 0xff
            let background = (paper >> shift) & 0xff
            let average = (foreground + background + 1) / 2
            result |= average << shift
        }
        return result
    }

    static func capture(_ view: ShellView, profile: TerminalProfile) -> TerminalAppearance? {
        let terminal = view.getTerminal()
        guard terminal.cols > 0, terminal.rows > 0, terminal.rows <= 65_536 / terminal.cols else { return nil }
        let foreground = nativeRGB(view.nativeForegroundColor) ?? 0xf0f0f0
        let background = nativeRGB(view.nativeBackgroundColor) ?? 0x000000
        let defaultPaint = Paint()
        var text = ""
        var count = 0
        var runs: [TerminalAppearance.Run] = []
        var current = defaultPaint
        var start = 0
        var visibleEnd = 0

        func append(_ character: Character, paint: Paint) {
            if current != paint {
                if current != defaultPaint, runs.count < 7000 {
                    runs.append(.init(offset: start, length: count - start,
                                      foreground: current.foreground, background: current.background, style: current.style))
                }
                current = paint
                start = count
            }
            text.append(character)
            count += character.utf16.count
        }

        for row in 0..<terminal.rows {
            if row > 0 { append("\n", paint: defaultPaint) }
            guard let line = terminal.getLine(row: row) else { continue }
            var end = min(line.getTrimmedLength(), terminal.cols, line.count)
            let limit = min(terminal.cols, line.count)
            if end < limit {
                for column in stride(from: limit - 1, through: end, by: -1) {
                    let attributes = line[column].attribute
                    if attributes.bg != .defaultColor || attributes.style.contains(.inverse) {
                        end = column + 1
                        break
                    }
                }
            }
            var previousWidth: Int8 = 1
            for column in 0..<end {
                let cell = line[column]
                let glyph = terminal.getCharacter(for: cell)
                if glyph == "\0", previousWidth == 2 {
                    previousWidth = 1
                    continue
                }
                previousWidth = cell.width
                let attribute = cell.attribute
                let flags = attribute.style
                let reversed = flags.contains(.inverse)
                let fg = reversed ? attribute.bg : attribute.fg
                let bg = reversed ? attribute.fg : attribute.bg
                var ink = resolve(fg, defaultColor: reversed ? background : foreground,
                                  inverted: background, bold: flags.contains(.bold), bright: view.useBrightColors,
                                  profile: profile)
                let paper = resolve(bg, defaultColor: reversed ? foreground : background,
                                    inverted: foreground, bold: false, bright: true, profile: profile)
                if flags.contains(.dim) {
                    ink = dimmed(ink, over: paper)
                }
                var style = flags.rawValue & 195  // Bold, underline, italic and strike-through.
                if !view.useBrightColors, case .ansi256(let index) = fg, index > 7 { style |= 1 }
                let paint = Paint(foreground: ink == foreground ? nil : ink,
                                  background: paper == background ? nil : paper, style: style == 0 ? nil : style)
                let character: Character = glyph == "\0" || flags.contains(.invisible) ? " " : glyph
                append(character, paint: paint)
            }
            if end > 0 { visibleEnd = count }
        }
        if current != defaultPaint, runs.count < 7000 {
            runs.append(.init(offset: start, length: count - start,
                              foreground: current.foreground, background: current.background, style: current.style))
        }
        if visibleEnd < count {
            // Only trailing empty rows remain, so the removed UTF-16 units are all newlines.
            text.removeLast(count - visibleEnd)
        }
        guard text.utf8.count <= 100_000 else { return nil }
        return TerminalAppearance(text: text, foreground: foreground, background: background, runs: runs)
    }

    private static func resolve(_ color: Attribute.Color, defaultColor: UInt32, inverted: UInt32,
                                bold: Bool, bright: Bool, profile: TerminalProfile) -> UInt32 {
        switch color {
        case .defaultColor: return defaultColor
        case .defaultInvertedColor: return inverted
        case .trueColor(let red, let green, let blue): return rgb(UInt16(red), UInt16(green), UInt16(blue))
        case .ansi256(let index):
            let original = Int(index)
            let value = bright ? (original < 7 && bold ? original + 8 : original) : max(0, original > 7 ? original - 8 : original)
            if let override = profile.colors[value], override <= 0xff_ffff { return override }
            if ansi.indices.contains(value) { return ansi[value] }
            if value >= 232 {
                let level = UInt16(8 + (value - 232) * 10)
                return rgb(level, level, level)
            }
            let steps: [UInt16] = [0, 95, 135, 175, 215, 255]
            let cube = value - 16
            return rgb(steps[cube / 36], steps[(cube / 6) % 6], steps[cube % 6])
        }
    }

    private static func nativeRGB(_ native: NSColor) -> UInt32? {
        guard let color = native.usingColorSpace(.sRGB) else { return nil }
        let channels = [color.redComponent, color.greenComponent, color.blueComponent]
        guard channels.allSatisfy(\.isFinite) else { return nil }
        return channels.reduce(0) { ($0 << 8) | UInt32((min(1, max(0, $1)) * 255).rounded()) }
    }

    private static func rgb(_ red: UInt16, _ green: UInt16, _ blue: UInt16) -> UInt32 {
        (UInt32(red) << 16) | (UInt32(green) << 8) | UInt32(blue)
    }
}
