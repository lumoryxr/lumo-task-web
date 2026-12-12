// Real OS-level left click at a screen point (macOS), like a user's mouse.
// Used by electron-smoke.mac.spec.ts. usage: click <x> <y> (points, top-left origin)
import ApplicationServices
import Foundation

let x = Double(CommandLine.arguments[1])!
let y = Double(CommandLine.arguments[2])!
let p = CGPoint(x: x, y: y)
print("AXIsProcessTrusted=\(AXIsProcessTrusted())")
let src = CGEventSource(stateID: .hidSystemState)
func post(_ type: CGEventType) {
  CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
}
post(.mouseMoved); usleep(250_000)
post(.leftMouseDown); usleep(90_000)
post(.leftMouseUp); usleep(250_000)
print("clicked \(x),\(y)")
