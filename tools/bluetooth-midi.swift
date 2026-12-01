import AppKit
import CoreAudioKit
import CoreMIDI

func bluetoothNames(_ endpoints: [MIDIEndpointRef]) -> Set<String> {
    Set(endpoints.compactMap { endpoint in
        var name: Unmanaged<CFString>?
        MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &name)
        guard let text = name?.takeRetainedValue() as String?,
              text.hasPrefix("SEQTRAK_") else { return nil }
        return text
    })
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let picker = CABTLEMIDIWindowController()
func showPicker() {
    picker.showWindow(nil)
    app.unhide(nil)
    picker.window?.deminiaturize(nil)
    picker.window?.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)
}
FileHandle.standardInput.readabilityHandler = { input in
    if input.availableData.isEmpty {
        input.readabilityHandler = nil
        DispatchQueue.main.async { app.terminate(nil) }
        return
    }
    DispatchQueue.main.async { showPicker() }
}
DispatchQueue.main.async {
    showPicker()
    guard let window = picker.window, window.isVisible else { exit(1) }
    _ = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { _ in
        DispatchQueue.main.async { app.terminate(nil) }
    }
    Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { _ in
        let inputs = bluetoothNames((0..<MIDIGetNumberOfSources()).map(MIDIGetSource))
        let outputs = bluetoothNames((0..<MIDIGetNumberOfDestinations()).map(MIDIGetDestination))
        if !inputs.isDisjoint(with: outputs) { picker.close() }
    }
    print("ready")
    fflush(stdout)
}
app.run()
