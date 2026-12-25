// DesktopHelper — macOS native automation helper for MoveClick.
//
// Protocol: one JSON object per line on stdin, one JSON object per line on stdout.
//   request:  {"id": 1, "cmd": "click", "args": {"x": 100, "y": 200}}
//   response: {"id": 1, "ok": true, "result": {...}}  |  {"id": 1, "ok": false, "error": "..."}
//
// All coordinates are macOS global display points (origin = top-left of the main display),
// which is the coordinate space CGEvent and CGDisplayBounds use.
//
// This process never executes shell commands. App launching uses NSWorkspace / `open -a`
// with an argument vector (no shell), and only the commands listed in `handle` exist.

import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

// MARK: - Errors / JSON helpers

struct HelperError: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

func num(_ args: [String: Any], _ key: String) throws -> Double {
    if let v = args[key] as? Double { return v }
    if let v = args[key] as? Int { return Double(v) }
    if let v = args[key] as? NSNumber { return v.doubleValue }
    throw HelperError("missing numeric argument '\(key)'")
}

func optNum(_ args: [String: Any], _ key: String) -> Double? {
    if let v = args[key] as? Double { return v }
    if let v = args[key] as? Int { return Double(v) }
    if let v = args[key] as? NSNumber { return v.doubleValue }
    return nil
}

func str(_ args: [String: Any], _ key: String) throws -> String {
    guard let v = args[key] as? String else { throw HelperError("missing string argument '\(key)'") }
    return v
}

let stdoutLock = NSLock()
func emit(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
    stdoutLock.lock()
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
    stdoutLock.unlock()
}

// MARK: - Displays

func displayInfo(_ id: CGDirectDisplayID) -> [String: Any] {
    let b = CGDisplayBounds(id)
    var scale = 1.0
    if let mode = CGDisplayCopyDisplayMode(id), mode.width > 0 {
        scale = Double(mode.pixelWidth) / Double(mode.width)
    }
    return [
        "id": Int(id),
        "x": Double(b.origin.x), "y": Double(b.origin.y),
        "width": Double(b.size.width), "height": Double(b.size.height),
        "scaleFactor": scale,
        "primary": CGDisplayIsMain(id) != 0,
    ]
}

func activeDisplays() -> [CGDirectDisplayID] {
    var count: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &count)
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
    CGGetActiveDisplayList(count, &ids, &count)
    return Array(ids.prefix(Int(count)))
}

// MARK: - Screen capture (ScreenCaptureKit)

func awaitSync<T>(_ body: @escaping (@escaping (Result<T, Error>) -> Void) -> Void) throws -> T {
    let sem = DispatchSemaphore(value: 0)
    var out: Result<T, Error> = .failure(HelperError("timeout"))
    body { r in out = r; sem.signal() }
    if sem.wait(timeout: .now() + 15) == .timedOut { throw HelperError("screen capture timed out") }
    return try out.get()
}

func screenshot(_ args: [String: Any]) throws -> [String: Any] {
    guard CGPreflightScreenCaptureAccess() else {
        throw HelperError("Screen Recording permission not granted")
    }
    let requested = optNum(args, "displayId").map { CGDirectDisplayID(UInt32($0)) } ?? CGMainDisplayID()
    let maxW = optNum(args, "maxWidth") ?? 1280
    let maxH = optNum(args, "maxHeight") ?? 800
    let quality = optNum(args, "quality") ?? 0.75
    let excludePids = Set(((args["excludePids"] as? [Any]) ?? []).compactMap { ($0 as? NSNumber)?.int32Value })

    let content: SCShareableContent = try awaitSync { done in
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { c, e in
            if let c = c { done(.success(c)) } else { done(.failure(e ?? HelperError("no shareable content"))) }
        }
    }
    guard let display = content.displays.first(where: { $0.displayID == requested }) else {
        throw HelperError("display \(requested) not found")
    }
    let excluded = content.applications.filter { excludePids.contains($0.processID) }
    let filter = SCContentFilter(display: display, excludingApplications: excluded, exceptingWindows: [])

    // Output size: fit the display's point size inside maxW x maxH (never upscale).
    let pw = Double(display.width), ph = Double(display.height)
    let s = min(1.0, min(maxW / pw, maxH / ph))
    let outW = Int((pw * s).rounded()), outH = Int((ph * s).rounded())

    let config = SCStreamConfiguration()
    config.width = outW
    config.height = outH
    config.showsCursor = false  // cursor adds noise to change detection; the model does not need it
    config.scalesToFit = true

    let image: CGImage = try awaitSync { done in
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { img, e in
            if let img = img { done(.success(img)) } else { done(.failure(e ?? HelperError("capture failed"))) }
        }
    }

    var result: [String: Any] = [
        "data": try encodeJPEG(image, quality: quality),
        "mimeType": "image/jpeg",
        "width": image.width,
        "height": image.height,
        "display": displayInfo(requested),
        "fingerprint": fingerprint(image),
    ]
    // Optional small preview for task history (avoids storing full screenshots).
    if let tw = optNum(args, "thumbnailWidth"), tw >= 16, Int(tw) < image.width {
        let w = Int(tw), h = max(1, Int((Double(image.height) * tw / Double(image.width)).rounded()))
        if let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                               space: CGColorSpaceCreateDeviceRGB(),
                               bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) {
            ctx.interpolationQuality = .high
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            if let small = ctx.makeImage() {
                result["thumbnail"] = try encodeJPEG(small, quality: 0.6)
            }
        }
    }
    return result
}

func encodeJPEG(_ image: CGImage, quality: Double) throws -> String {
    let data = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
        throw HelperError("jpeg encoder unavailable")
    }
    CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { throw HelperError("jpeg encode failed") }
    return (data as Data).base64EncodedString()
}

/// 96x60 grayscale thumbnail used for cheap local change detection (area-averaged).
func fingerprint(_ image: CGImage) -> [Int] {
    let w = 96, h = 60
    var pixels = [UInt8](repeating: 0, count: w * h)
    let ok = pixels.withUnsafeMutableBytes { buf -> Bool in
        guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8,
                                  bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                                  bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        ctx.interpolationQuality = .high
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        return true
    }
    return ok ? pixels.map { Int($0) } : []
}

// MARK: - Mouse

func currentCursor() -> CGPoint {
    CGEvent(source: nil)?.location ?? .zero
}

func post(_ e: CGEvent?) {
    e?.post(tap: .cghidEventTap)
}

func moveMouse(_ p: CGPoint) {
    post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
    usleep(15_000)
}

func click(_ p: CGPoint, button: String, count: Int) {
    let (down, up, btn): (CGEventType, CGEventType, CGMouseButton) = {
        switch button {
        case "right": return (.rightMouseDown, .rightMouseUp, .right)
        case "middle": return (.otherMouseDown, .otherMouseUp, .center)
        default: return (.leftMouseDown, .leftMouseUp, .left)
        }
    }()
    moveMouse(p)
    for i in 1...max(1, count) {
        let d = CGEvent(mouseEventSource: nil, mouseType: down, mouseCursorPosition: p, mouseButton: btn)
        d?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
        post(d)
        usleep(20_000)
        let u = CGEvent(mouseEventSource: nil, mouseType: up, mouseCursorPosition: p, mouseButton: btn)
        u?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
        post(u)
        usleep(60_000)
    }
}

func drag(from a: CGPoint, to b: CGPoint) {
    moveMouse(a)
    post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: a, mouseButton: .left))
    usleep(80_000)
    let steps = 20
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let p = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
        post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left))
        usleep(12_000)
    }
    usleep(60_000)
    post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: b, mouseButton: .left))
}

func scroll(at p: CGPoint, direction: String, amount: Int32) throws {
    // CG wheel convention: wheel1 > 0 reveals content above (scroll up),
    // wheel2 > 0 reveals content to the left (scroll left).
    let (dy, dx): (Int32, Int32) = try {
        switch direction {
        case "up": return (amount, 0)
        case "down": return (-amount, 0)
        case "left": return (0, amount)
        case "right": return (0, -amount)
        default: throw HelperError("direction must be up, down, left or right")
        }
    }()
    moveMouse(p)
    // Send one line per event so apps with smooth scrolling register every notch.
    for _ in 0..<max(1, abs(Int(dy == 0 ? dx : dy))) {
        let e = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2,
                        wheel1: dy.signum(), wheel2: dx.signum(), wheel3: 0)
        post(e)
        usleep(15_000)
    }
}

// MARK: - Keyboard

// US ANSI virtual key codes (Carbon kVK_*).
let keyCodes: [String: CGKeyCode] = [
    "a": 0x00, "s": 0x01, "d": 0x02, "f": 0x03, "h": 0x04, "g": 0x05, "z": 0x06, "x": 0x07,
    "c": 0x08, "v": 0x09, "b": 0x0B, "q": 0x0C, "w": 0x0D, "e": 0x0E, "r": 0x0F, "y": 0x10,
    "t": 0x11, "1": 0x12, "2": 0x13, "3": 0x14, "4": 0x15, "6": 0x16, "5": 0x17, "=": 0x18,
    "9": 0x19, "7": 0x1A, "-": 0x1B, "8": 0x1C, "0": 0x1D, "]": 0x1E, "o": 0x1F, "u": 0x20,
    "[": 0x21, "i": 0x22, "p": 0x23, "l": 0x25, "j": 0x26, "'": 0x27, "k": 0x28, ";": 0x29,
    "\\": 0x2A, ",": 0x2B, "/": 0x2C, "n": 0x2D, "m": 0x2E, ".": 0x2F, "`": 0x32,
    "return": 0x24, "enter": 0x24, "tab": 0x30, "space": 0x31, "backspace": 0x33, "delete": 0x33,
    "escape": 0x35, "esc": 0x35, "forwarddelete": 0x75, "home": 0x73, "end": 0x77,
    "pageup": 0x74, "pagedown": 0x79, "left": 0x7B, "right": 0x7C, "down": 0x7D, "up": 0x7E,
    "f1": 0x7A, "f2": 0x78, "f3": 0x63, "f4": 0x76, "f5": 0x60, "f6": 0x61, "f7": 0x62,
    "f8": 0x64, "f9": 0x65, "f10": 0x6D, "f11": 0x67, "f12": 0x6F,
]

let modifierFlags: [String: CGEventFlags] = [
    "cmd": .maskCommand, "command": .maskCommand, "meta": .maskCommand, "super": .maskCommand,
    "ctrl": .maskControl, "control": .maskControl,
    "alt": .maskAlternate, "option": .maskAlternate, "opt": .maskAlternate,
    "shift": .maskShift, "fn": .maskSecondaryFn,
]

let modifierKeyCodes: [String: CGKeyCode] = [
    "cmd": 0x37, "command": 0x37, "meta": 0x37, "super": 0x37,
    "ctrl": 0x3B, "control": 0x3B, "alt": 0x3A, "option": 0x3A, "opt": 0x3A, "shift": 0x38, "fn": 0x3F,
]

func pressKeys(_ keys: [String]) throws {
    var flags: CGEventFlags = []
    var mods: [(code: CGKeyCode, flag: CGEventFlags)] = []
    var mainKey: CGKeyCode?
    // Validate everything before posting any event.
    for raw in keys {
        let k = raw.lowercased()
        if let f = modifierFlags[k], let c = modifierKeyCodes[k] {
            flags.insert(f)
            mods.append((c, f))
        } else if let c = keyCodes[k] {
            if mainKey != nil { throw HelperError("only one non-modifier key per combination") }
            mainKey = c
        } else {
            throw HelperError("unknown key '\(raw)'")
        }
    }
    // Press modifiers explicitly so apps that watch flagsChanged see them.
    var held: CGEventFlags = []
    for m in mods {
        held.insert(m.flag)
        let e = CGEvent(keyboardEventSource: nil, virtualKey: m.code, keyDown: true)
        e?.flags = held
        post(e)
        usleep(10_000)
    }
    if let k = mainKey {
        let d = CGEvent(keyboardEventSource: nil, virtualKey: k, keyDown: true)
        d?.flags = flags
        post(d)
        usleep(20_000)
        let u = CGEvent(keyboardEventSource: nil, virtualKey: k, keyDown: false)
        u?.flags = flags
        post(u)
        usleep(10_000)
    }
    for m in mods.reversed() {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: m.code, keyDown: false)
        e?.flags = []
        post(e)
        usleep(10_000)
    }
}

func typeText(_ text: String) {
    // Newlines and tabs are sent as real key presses; everything else as unicode strings,
    // which is keyboard-layout independent.
    var buffer: [UniChar] = []
    func flush() {
        var i = 0
        while i < buffer.count {
            let chunk = Array(buffer[i..<min(i + 16, buffer.count)])
            let d = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)
            d?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
            post(d)
            let u = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
            u?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
            post(u)
            usleep(12_000)
            i += 16
        }
        buffer.removeAll()
    }
    for ch in text {
        if ch == "\n" || ch == "\r\n" {
            flush(); try? pressKeys(["return"])
        } else if ch == "\t" {
            flush(); try? pressKeys(["tab"])
        } else {
            buffer.append(contentsOf: Array(String(ch).utf16))
        }
    }
    flush()
}

// MARK: - Applications / windows

/// The app whose window is on top, asked of the window server on every call.
/// NSWorkspace.frontmostApplication is a cached value that a long-lived helper sees seconds
/// late (measured: ~3 s after another app hid itself, sometimes for a whole task), so it is
/// only the fallback for when no normal window is on screen.
func frontmostPid() -> pid_t? {
    if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
       let top = list.first(where: { w in
           (w[kCGWindowLayer as String] as? Int) == 0 &&
           ((w[kCGWindowAlpha as String] as? Double) ?? 1) > 0 &&
           ((w[kCGWindowBounds as String] as? [String: Any]).flatMap { CGRect(dictionaryRepresentation: $0 as CFDictionary) }.map { $0.width > 1 && $0.height > 1 } ?? false)
       }),
       let pid = top[kCGWindowOwnerPID as String] as? Int32 {
        return pid
    }
    return NSWorkspace.shared.frontmostApplication?.processIdentifier
}

func frontmostApp() -> [String: Any] {
    guard let pid = frontmostPid(), let app = NSRunningApplication(processIdentifier: pid) else { return [:] }
    var info: [String: Any] = [
        "name": app.localizedName ?? "",
        "bundleId": app.bundleIdentifier ?? "",
        "pid": Int(app.processIdentifier),
    ]
    // Window title (needs Screen Recording permission for other apps' titles).
    if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
        if let w = list.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == app.processIdentifier && ($0[kCGWindowLayer as String] as? Int) == 0 }) {
            info["windowTitle"] = w[kCGWindowName as String] as? String ?? ""
            // Global points, top-left origin — same space as everything else.
            if let b = w[kCGWindowBounds as String] as? [String: Any],
               let rect = CGRect(dictionaryRepresentation: b as CFDictionary) {
                info["windowBounds"] = ["x": Double(rect.origin.x), "y": Double(rect.origin.y),
                                        "width": Double(rect.size.width), "height": Double(rect.size.height)]
            }
        }
    }
    return info
}

func runningApps() -> [[String: Any]] {
    NSWorkspace.shared.runningApplications
        .filter { $0.activationPolicy == .regular }
        .map { ["name": $0.localizedName ?? "", "bundleId": $0.bundleIdentifier ?? "", "pid": Int($0.processIdentifier), "active": $0.isActive] }
}

func launchApp(_ name: String) throws -> [String: Any] {
    // Restrict to plausible app names: no paths, no flags.
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " .-_&+()'"))
    guard !name.isEmpty, name.count <= 100, !name.hasPrefix("-"), name.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
        throw HelperError("invalid application name")
    }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    p.arguments = ["-a", name]
    let errPipe = Pipe()
    p.standardError = errPipe
    p.standardOutput = FileHandle.nullDevice
    try p.run()
    p.waitUntilExit()
    if p.terminationStatus != 0 {
        let msg = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        throw HelperError("could not open application '\(name)': \(msg.trimmingCharacters(in: .whitespacesAndNewlines))")
    }
    return ["launched": name]
}

func activateApp(_ name: String) throws -> [String: Any] {
    let lower = name.lowercased()
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    guard let app = apps.first(where: { ($0.localizedName ?? "").lowercased() == lower })
        ?? apps.first(where: { ($0.localizedName ?? "").lowercased().contains(lower) }) else {
        throw HelperError("application '\(name)' is not running")
    }
    app.unhide()
    app.activate(options: [.activateAllWindows])
    if waitUntilFrontmost(app.processIdentifier) {
        return ["activated": app.localizedName ?? name]
    }
    // macOS may refuse activation requests from background processes; LaunchServices
    // (the same path the Dock uses) is allowed to bring an app forward.
    if let url = app.bundleURL {
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true
        let sem = DispatchSemaphore(value: 0)
        NSWorkspace.shared.openApplication(at: url, configuration: config) { _, _ in sem.signal() }
        _ = sem.wait(timeout: .now() + 5)
        if waitUntilFrontmost(app.processIdentifier) {
            return ["activated": app.localizedName ?? name]
        }
    }
    throw HelperError("could not bring '\(app.localizedName ?? name)' to the front")
}

func waitUntilFrontmost(_ pid: pid_t, timeout: TimeInterval = 1.5) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    repeat {
        if frontmostPid() == pid { return true }
        usleep(50_000)
    } while Date() < deadline
    return false
}

// MARK: - Dispatcher

/// Commands that post input events. Without Accessibility permission macOS drops these
/// events silently, so we refuse up front instead of pretending they worked.
let inputCommands: Set<String> = ["move", "click", "drag", "scroll", "type", "keys"]

func handle(_ cmd: String, _ args: [String: Any]) throws -> Any {
    if inputCommands.contains(cmd) && !AXIsProcessTrusted() {
        throw HelperError("Accessibility permission not granted")
    }
    switch cmd {
    case "ping":
        return ["pong": true, "version": 1]
    case "permissions":
        return ["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess()]
    case "requestPermissions":
        let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        let ax = AXIsProcessTrustedWithOptions(opts)
        let sr = CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
        return ["accessibility": ax, "screenRecording": sr]
    case "displays":
        return activeDisplays().map(displayInfo)
    case "screenshot":
        return try screenshot(args)
    case "cursor":
        let p = currentCursor()
        return ["x": Double(p.x), "y": Double(p.y)]
    case "move":
        moveMouse(CGPoint(x: try num(args, "x"), y: try num(args, "y")))
        return [:]
    case "click":
        click(CGPoint(x: try num(args, "x"), y: try num(args, "y")),
              button: (args["button"] as? String) ?? "left",
              count: Int(optNum(args, "count") ?? 1))
        return [:]
    case "drag":
        drag(from: CGPoint(x: try num(args, "fromX"), y: try num(args, "fromY")),
             to: CGPoint(x: try num(args, "toX"), y: try num(args, "toY")))
        return [:]
    case "scroll":
        try scroll(at: CGPoint(x: try num(args, "x"), y: try num(args, "y")),
                   direction: (args["direction"] as? String) ?? "",
                   amount: Int32(max(1, min(50, optNum(args, "amount") ?? 3))))
        return [:]
    case "type":
        typeText(try str(args, "text"))
        return [:]
    case "keys":
        guard let keys = args["keys"] as? [String], !keys.isEmpty else { throw HelperError("missing 'keys'") }
        try pressKeys(keys)
        return [:]
    case "frontmostApp":
        return frontmostApp()
    case "runningApps":
        return runningApps()
    case "launchApp":
        return try launchApp(try str(args, "name"))
    case "activateApp":
        return try activateApp(try str(args, "name"))
    default:
        throw HelperError("unknown command '\(cmd)'")
    }
}

// Needed so NSWorkspace / NSRunningApplication activation work from a CLI process.
_ = NSApplication.shared
NSApp.setActivationPolicy(.prohibited)

setvbuf(stdout, nil, _IOLBF, 0)

// Commands run one at a time on a background thread. The main thread runs the run loop,
// because NSWorkspace (frontmost app, running apps) only refreshes its state there —
// without it a long-lived helper reports stale apps.
Thread.detachNewThread {
    while let line = readLine(strippingNewline: true) {
        if line.isEmpty { continue }
        guard let data = line.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            emit(["id": -1, "ok": false, "error": "invalid JSON request"])
            continue
        }
        let id = obj["id"] ?? -1
        let cmd = obj["cmd"] as? String ?? ""
        let args = obj["args"] as? [String: Any] ?? [:]
        do {
            let result = try handle(cmd, args)
            emit(["id": id, "ok": true, "result": result])
        } catch {
            emit(["id": id, "ok": false, "error": "\(error)"])
        }
    }
    exit(0) // stdin closed: parent went away
}
RunLoop.main.run()
