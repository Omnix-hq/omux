import Foundation

/// Desktop-only authority. Neither reconnecting nor verifying resets the session deadline.
struct TrustedInput {
    static let durationRange = 1...1440
    private(set) var id = UUID()
    let deadline: ContinuousClock.Instant
    let displayEnd: Date
    private(set) var checkpoint: ContinuousClock.Instant?
    private(set) var displayCheck: Date?

    init?(minutes: Int, strict: Bool = false, now: ContinuousClock.Instant = .now, wall: Date = .now) {
        guard Self.durationRange.contains(minutes) else { return nil }
        let seconds = minutes * 60
        deadline = now.advanced(by: .seconds(seconds))
        displayEnd = wall.addingTimeInterval(Double(seconds))
        if strict { scheduleCheck(now: now, wall: wall) }
    }

    private mutating func scheduleCheck(now: ContinuousClock.Instant, wall: Date) {
        let next = now.advanced(by: .seconds(1800))
        checkpoint = next < deadline ? next : nil
        displayCheck = checkpoint == nil ? nil : wall.addingTimeInterval(1800)
    }

    func active(now: ContinuousClock.Instant = .now, wall: Date = .now) -> Bool {
        now < deadline && wall < displayEnd
    }

    func requiresVerification(now: ContinuousClock.Instant = .now) -> Bool {
        checkpoint.map { now >= $0 } ?? false
    }

    mutating func verify(now: ContinuousClock.Instant = .now, wall: Date = .now) -> Bool {
        guard active(now: now, wall: wall), requiresVerification(now: now) else { return false }
        id = UUID()
        scheduleCheck(now: now, wall: wall)
        return true
    }
}
