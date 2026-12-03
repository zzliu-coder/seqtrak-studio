import AudioToolbox
import Foundation

func require(_ status: OSStatus, _ operation: String) {
    guard status == noErr else {
        fputs("\(operation) failed (Core Audio \(status)).\n", stderr)
        exit(1)
    }
}

var property = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyDevices,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
)
let system = AudioObjectID(kAudioObjectSystemObject)
var size: UInt32 = 0
require(AudioObjectGetPropertyDataSize(system, &property, 0, nil, &size), "List audio devices")
var devices = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
require(AudioObjectGetPropertyData(system, &property, 0, nil, &size, &devices), "Read audio devices")
var inputUID: CFString?
for device in devices {
    property.mScope = kAudioObjectPropertyScopeGlobal
    property.mSelector = kAudioObjectPropertyName
    var name: Unmanaged<CFString>?
    size = UInt32(MemoryLayout.size(ofValue: name))
    guard AudioObjectGetPropertyData(device, &property, 0, nil, &size, &name) == noErr,
          name?.takeRetainedValue() as String? == "SEQTRAK" else { continue }
    property.mScope = kAudioDevicePropertyScopeInput
    property.mSelector = kAudioDevicePropertyStreams
    guard AudioObjectGetPropertyDataSize(device, &property, 0, nil, &size) == noErr, size > 0 else { continue }
    property.mScope = kAudioObjectPropertyScopeGlobal
    property.mSelector = kAudioDevicePropertyDeviceUID
    var value: Unmanaged<CFString>?
    size = UInt32(MemoryLayout.size(ofValue: value))
    require(AudioObjectGetPropertyData(device, &property, 0, nil, &size, &value), "Read SEQTRAK USB audio UID")
    inputUID = value?.takeRetainedValue()
    break
}
guard var uid = inputUID else {
    fputs("SEQTRAK USB audio input was not found. Connect a USB data cable.\n", stderr)
    exit(1)
}
let arguments = CommandLine.arguments
if arguments.count == 2 && arguments[1] == "--check" {
    print("SEQTRAK USB audio available")
    exit(0)
}
let singleHit = arguments.count == 4 && arguments[3] == "--single-hit"
guard arguments.count == 3 || singleHit, let seconds = Double(arguments[2]), (1...600).contains(seconds) else {
    fputs("Usage: swift seqtrak-usb-audio.swift output.wav seconds (1–600) [--single-hit]\n", stderr)
    exit(2)
}

let sampleRate = 44100.0
var format = AudioStreamBasicDescription(
    mSampleRate: sampleRate, mFormatID: kAudioFormatLinearPCM,
    mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked,
    mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 2,
    mBitsPerChannel: 16, mReserved: 0
)
let output = URL(fileURLWithPath: arguments[1])
var audioFile: AudioFileID?
require(AudioFileCreateWithURL(output as CFURL, kAudioFileWAVEType, &format, [], &audioFile), "Create WAV")

final class Capture {
    let file: AudioFileID
    let lock = NSLock()
    let firstBuffer = DispatchSemaphore(value: 0)
    var bytes: Int64 = 0
    var peak: Int32 = 0
    var status: OSStatus = noErr
    init(file: AudioFileID) { self.file = file }
}
let capture = Capture(file: audioFile!)
var audioQueue: AudioQueueRef?
require(AudioQueueNewInput(&format, { context, queue, buffer, _, _, _ in
    let capture = Unmanaged<Capture>.fromOpaque(context!).takeUnretainedValue()
    var count = buffer.pointee.mAudioDataByteSize
    capture.lock.lock()
    if count > 0 && capture.status == noErr {
        let first = capture.bytes == 0
        let pcm = buffer.pointee.mAudioData.assumingMemoryBound(to: Int16.self)
        for index in 0..<(Int(count) / 2) {
            capture.peak = max(capture.peak, abs(Int32(pcm[index])))
        }
        capture.status = AudioFileWriteBytes(capture.file, false, capture.bytes, &count, buffer.pointee.mAudioData)
        capture.bytes += Int64(count)
        if first && count > 0 { capture.firstBuffer.signal() }
    }
    capture.lock.unlock()
    AudioQueueEnqueueBuffer(queue, buffer, 0, nil)
}, Unmanaged.passUnretained(capture).toOpaque(), nil, nil, 0, &audioQueue), "Open audio input")
let queue = audioQueue!
let uidSize = UInt32(MemoryLayout.size(ofValue: uid))
require(withUnsafePointer(to: &uid) {
    AudioQueueSetProperty(queue, kAudioQueueProperty_CurrentDevice, $0, uidSize)
}, "Select SEQTRAK USB input")
for _ in 0..<3 {
    var buffer: AudioQueueBufferRef?
    require(AudioQueueAllocateBuffer(queue, 16384, &buffer), "Allocate audio buffer")
    require(AudioQueueEnqueueBuffer(queue, buffer!, 0, nil), "Queue audio buffer")
}
require(AudioQueueStart(queue, nil), "Start recording")
var preRollFrames: Int64 = 0
var preRollPeak: Int32 = 0
if singleHit && capture.firstBuffer.wait(timeout: .now() + 5) == .timedOut {
    fputs("No input frames arrived from SEQTRAK USB. Check the cable and macOS audio permission.\n", stderr)
    exit(1)
}
print("READY")
fflush(stdout)
if singleHit {
    guard readLine() == "ARM" else { exit(1) }
    capture.lock.lock()
    preRollFrames = capture.bytes / 4
    preRollPeak = capture.peak
    let prerollStatus = capture.status
    capture.lock.unlock()
    require(prerollStatus, "Write preroll")
    guard preRollPeak <= 64 else {
        fputs("The SEQTRAK USB mix is already audible. Silence other instruments, inputs and effect tails.\n", stderr)
        exit(1)
    }
    print("ARMED")
    fflush(stdout)
    guard readLine() == "HIT" else { exit(1) }
}
Thread.sleep(forTimeInterval: seconds)
require(AudioQueueStop(queue, true), "Stop recording")
require(AudioQueueDispose(queue, true), "Close audio input")
require(AudioFileClose(capture.file), "Finish WAV")
require(capture.status, "Write audio")
guard capture.bytes > 0 else {
    fputs("SEQTRAK input delivered no audio frames. Check macOS microphone permission.\n", stderr)
    exit(1)
}
let frames = capture.bytes / 4
print("{\"frames\":\(frames),\"sample_rate\":44100,\"channels\":2,\"peak\":\(capture.peak),\"preroll_frames\":\(preRollFrames),\"preroll_peak\":\(preRollPeak)}")
