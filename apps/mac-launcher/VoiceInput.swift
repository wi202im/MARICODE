import AppKit
import Speech
import AVFoundation

// Raw audio stays in the device recognizer; no audio files, cloud fallback or chat sending.
final class VoiceInput {
    private var id: String?
    private var tapInstalled = false
    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var recognizer: SFSpeechRecognizer?
    private var endLocal: (() -> Void)?
    private var cancelLocal: (() -> Void)?
    private var deadline: Timer?
    private var finishTimer: Timer?
    private var emit: (([String: String]) -> Void)?

    func start(_ id: String, emit: @escaping ([String: String]) -> Void) {
        guard self.id == nil else { emit(["id": id, "type": "error", "message": "음성 입력이 이미 진행 중입니다."]); return }
        self.id = id; self.emit = emit
        SFSpeechRecognizer.requestAuthorization { [weak self] authorization in
            DispatchQueue.main.async {
                guard let self, self.id == id else { return }
                guard authorization == .authorized else { self.fail("음성 인식 권한을 확인하세요. 도움말 → 개인정보 보호 및 보안 안내 → 음성 입력"); return }
                AVCaptureDevice.requestAccess(for: .audio) { [weak self] allowed in
                    DispatchQueue.main.async {
                        guard let self, self.id == id else { return }
                        guard allowed else { self.fail("마이크 권한을 확인하세요. 도움말 → 개인정보 보호 및 보안 안내 → 음성 입력"); return }
                        guard NSApp.isActive else { self.fail("앱으로 돌아온 뒤 음성 입력을 다시 시작해 주세요."); return }
                        self.listen(id)
                    }
                }
            }
        }
    }
    private func listen(_ id: String) {
        let engine = AVAudioEngine()
        let format = engine.inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { fail("사용할 수 있는 마이크가 없습니다."); return }
        self.engine = engine
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            Task { @MainActor [weak self] in
                let local = await KoreanSpeechStream.installed()
                guard let self, self.id == id, self.finishTimer == nil else { return }
                guard let local else { self.listenLegacy(id, engine, format); return }
                do {
                    let stream = try await KoreanSpeechStream(local, source: format) { [weak self] event in
                        guard let self, self.id == id else { return }
                        switch event {
                        case .result(let text): self.emit?(["id": id, "type": "result", "text": text])
                        case .end: self.finish()
                        case .failed: self.fail("한국어 음성 인식이 중단됐습니다. 다시 시작해 주세요.")
                        }
                    }
                    guard self.id == id, self.finishTimer == nil, NSApp.isActive else { stream.cancel(); return }
                    self.endLocal = stream.finish
                    self.cancelLocal = stream.cancel
                    self.capture(id, engine, format, stream.append)
                } catch {
                    guard self.id == id, self.finishTimer == nil else { return }
                    self.listenLegacy(id, engine, format)
                }
            }
            return
        }
        #endif
        listenLegacy(id, engine, format)
    }
    private func listenLegacy(_ id: String, _ engine: AVAudioEngine, _ format: AVAudioFormat) {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")), recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            fail("이 Mac에서 한국어 기기 내 음성 인식을 사용할 수 없습니다. macOS 키보드의 받아쓰기를 이용하세요."); return
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true; request.shouldReportPartialResults = true
        self.request = request; self.recognizer = recognizer
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.id == id else { return }
                if let result {
                    self.emit?(["id": id, "type": "result", "text": result.bestTranscription.formattedString])
                    if result.isFinal { self.finish(); return }
                }
                if error != nil { self.fail("음성 인식이 중단됐습니다. 마이크와 한국어 인식 지원을 확인한 뒤 다시 시작해 주세요.") }
            }
        }
        capture(id, engine, format) { request.append($0) }
    }
    private func capture(_ id: String, _ engine: AVAudioEngine, _ format: AVAudioFormat, _ append: @escaping (AVAudioPCMBuffer) -> Void) {
        let input = engine.inputNode
        guard input.outputFormat(forBus: 0) == format else { fail("마이크가 변경됐습니다. 다시 시작해 주세요."); return }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in append(buffer) }
        tapInstalled = true
        do {
            engine.prepare(); try engine.start(); emit?(["id": id, "type": "ready"])
            deadline = Timer.scheduledTimer(withTimeInterval: 60, repeats: false) { [weak self] _ in self?.stop(id) }
        } catch { fail("마이크를 시작하지 못했습니다. 다른 앱의 사용 여부와 권한을 확인하세요.") }
    }
    func stop(_ id: String) {
        guard self.id == id, finishTimer == nil else { return }
        // Stop capture now; allow the recognizer a bounded interval to finish its last words.
        guard let engine, tapInstalled else { cancel(); return }
        engine.stop(); endLocal?(); request?.endAudio(); deadline?.invalidate(); deadline = nil
        finishTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { [weak self] _ in self?.finish() }
    }
    func cancelIfRecording() { if engine != nil { cancel() } }
    func cancel(_ expected: String? = nil) {
        if let expected, expected != id { return }
        let old = id, callback = emit; cleanup()
        if let old { callback?(["id": old, "type": "error", "message": "음성 입력을 취소했습니다."]) }
    }
    private func fail(_ message: String) {
        let old = id, callback = emit; cleanup()
        if let old { callback?(["id": old, "type": "error", "message": message]) }
    }
    private func finish() {
        let old = id, callback = emit; cleanup()
        if let old { callback?(["id": old, "type": "end"]) }
    }
    private func cleanup() {
        id = nil; emit = nil; deadline?.invalidate(); deadline = nil; finishTimer?.invalidate(); finishTimer = nil
        engine?.stop()
        // A tap is installed only after a valid input format was found.
        if tapInstalled { engine?.inputNode.removeTap(onBus: 0); tapInstalled = false }
        cancelLocal?(); cancelLocal = nil; endLocal = nil
        request?.endAudio(); task?.cancel(); task = nil; request = nil; engine = nil; recognizer = nil
    }
}

#if compiler(>=6.2)
@available(macOS 26.0, *)
final class KoreanSpeechStream {
    enum Event { case result(String), end, failed }
    private let analyzer: SpeechAnalyzer
    private let writer: AsyncStream<AnalyzerInput>.Continuation
    private let converter: AVAudioConverter
    private let report: @MainActor (Event) -> Void
    private var reader: Task<Void, Never>?

    static func installed() async -> SpeechTranscriber? {
        guard SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.installedLocales.first(where: {
                  $0.language.languageCode?.identifier == "ko"
              }) else { return nil }
        return SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
    }

    init(_ transcriber: SpeechTranscriber, source: AVAudioFormat, report: @escaping @MainActor (Event) -> Void) async throws {
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]),
              let converter = AVAudioConverter(from: source, to: format) else { throw CocoaError(.featureUnsupported) }
        self.converter = converter
        self.report = report
        let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
        writer = continuation
        analyzer = SpeechAnalyzer(modules: [transcriber])
        try await analyzer.prepareToAnalyze(in: format)
        try await analyzer.start(inputSequence: stream)
        reader = Task { @MainActor in
            var confirmed = ""
            do {
                for try await result in transcriber.results {
                    guard !Task.isCancelled else { return }
                    let text = confirmed + String(result.text.characters)
                    report(.result(text))
                    if result.isFinal { confirmed = text }
                }
                if !Task.isCancelled { report(.end) }
            } catch { if !Task.isCancelled { report(.failed) } }
        }
    }

    // The input tap is serial. The analyzer must own its samples after the tap returns.
    func append(_ buffer: AVAudioPCMBuffer) {
        let format = converter.outputFormat
        let frames = ceil(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate)
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames) + 16) else {
            Task { await report(.failed) }; return
        }
        var supplied = false
        let status = converter.convert(to: output, error: nil) { _, state in
            if supplied { state.pointee = .noDataNow; return nil }
            supplied = true; state.pointee = .haveData
            return buffer
        }
        if status == .error { Task { await report(.failed) }; return }
        if output.frameLength > 0 { writer.yield(AnalyzerInput(buffer: output)) }
    }
    func finish() {
        writer.finish()
        Task {
            do { try await analyzer.finalizeAndFinishThroughEndOfInput() }
            catch { await report(.failed) }
        }
    }
    func cancel() {
        reader?.cancel()
        writer.finish()
        Task { await analyzer.cancelAndFinishNow() }
    }
}
#endif
