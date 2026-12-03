import AppKit
import CoreLocation
import CoreWLAN

struct Network: Encodable {
    let name: String
    let current: Bool
    let rssi: Int
}

struct ScanResult: Encodable {
    let state: String
    let networks: [Network]
    let currentNetwork: String?
}

final class WifiScanner: NSObject, NSApplicationDelegate, CLLocationManagerDelegate {
    let location = CLLocationManager()
    let output = URL(fileURLWithPath: CommandLine.arguments[1])
    let ask = CommandLine.arguments.contains("--ask")
    var scanning = false
    var finished = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        switch location.authorizationStatus {
        case .notDetermined where ask:
            location.delegate = self
            NSApp.activate(ignoringOtherApps: true)
            location.requestWhenInUseAuthorization()
            DispatchQueue.main.asyncAfter(deadline: .now() + 35) { self.finish("permission") }
        default:
            resolvePermission()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { resolvePermission() }
    }

    func resolvePermission() {
        switch location.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            if scanning { return }
            scanning = true
            DispatchQueue.global(qos: .userInitiated).async { self.scan() }
        case .denied, .restricted:
            finish("denied")
        default:
            finish("permission")
        }
    }

    func scan() {
        guard let adapter = CWWiFiClient.shared().interface(), adapter.powerOn() else {
            DispatchQueue.main.async { self.finish("unavailable") }
            return
        }
        do {
            let visible = try adapter.scanForNetworks(withSSID: nil)
            let connected = adapter.ssid()
            var strongest: [String: Int] = [:]
            for network in visible where network.wlanChannel?.channelBand == .band2GHz {
                guard let name = network.ssid, !name.isEmpty else { continue }
                strongest[name] = max(strongest[name] ?? Int.min, network.rssiValue)
            }
            let ordered = strongest.keys.sorted { first, second in
                if (first == connected) != (second == connected) { return first == connected }
                if strongest[first] != strongest[second] { return strongest[first]! > strongest[second]! }
                return first < second
            }
            let networks = ordered.map { Network(name: $0, current: $0 == connected, rssi: strongest[$0]!) }
            let state = visible.isEmpty || visible.contains(where: { $0.ssid != nil }) ? "ok" : "denied"
            DispatchQueue.main.async { self.finish(state, networks, current: connected) }
        } catch {
            DispatchQueue.main.async { self.finish("unavailable") }
        }
    }

    func finish(_ state: String, _ networks: [Network] = [], current: String? = nil) {
        if finished { return }
        finished = true
        let result = ScanResult(state: state, networks: networks, currentNetwork: current)
        do {
            try JSONEncoder().encode(result).write(to: output, options: .atomic)
            NSApp.terminate(nil)
        } catch {
            exit(1)
        }
    }
}

let app = NSApplication.shared
let scanner = WifiScanner()
app.setActivationPolicy(.accessory)
app.delegate = scanner
app.run()
