import AppKit
import AVFoundation
import Speech

// This window stays available while the user visits System Settings.
// Only the voice tab reads permission states. The guide never requests access.
final class PrivacyGuide: NSObject, NSWindowDelegate {
    enum Topic: Int, CaseIterable {
        case launch, files, voice
        var title: String {
            switch self {
            case .launch: return "앱 실행"
            case .files: return "파일 및 폴더"
            case .voice: return "음성 입력"
            }
        }
    }
    private let open: (URL) -> Bool
    private let voiceStatus: () -> String
    private let panel = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 540, height: 400),
                                 styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    private let topics = NSSegmentedControl(labels: Topic.allCases.map(\.title), trackingMode: .selectOne, target: nil, action: nil)
    private let heading = NSTextField(labelWithString: "")
    let path = NSTextField(wrappingLabelWithString: "")
    let steps = NSTextField(wrappingLabelWithString: "")
    let note = NSTextField(wrappingLabelWithString: "")

    init(open: @escaping (URL) -> Bool = { NSWorkspace.shared.open($0) },
         voiceStatus: @escaping () -> String = PrivacyGuide.currentVoiceStatus) {
        self.open = open
        self.voiceStatus = voiceStatus
        super.init()
        panel.title = "Maricode · 개인정보 보호 및 보안"
        panel.isReleasedWhenClosed = false
        panel.delegate = self
        topics.target = self
        topics.action = #selector(changeTopic)
        topics.controlSize = .large
        heading.font = .systemFont(ofSize: 20, weight: .semibold)
        path.textColor = .secondaryLabelColor
        steps.font = .systemFont(ofSize: 14)
        note.font = .systemFont(ofSize: 13, weight: .medium)
        let button = NSButton(title: "개인정보 보호 및 보안 열기…", target: self, action: #selector(openSettings))
        button.bezelStyle = .rounded
        button.controlSize = .large
        let stack = NSStackView(views: [topics, heading, path, steps, note, button])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        let content = panel.contentView!
        content.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 24)
        ])
        for label in [path, steps, note] {
            label.preferredMaxLayoutWidth = 492
            label.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        select(.launch)
        panel.center()
    }

    func show(_ topic: Topic) {
        select(topic)
        panel.makeKeyAndOrderFront(nil)
    }
    @objc private func changeTopic() {
        if let selected = Topic(rawValue: topics.selectedSegment) { select(selected) }
    }
    func windowDidBecomeKey(_ notification: Notification) {
        if topics.selectedSegment == Topic.voice.rawValue { select(.voice) }
    }

    func select(_ topic: Topic) {
        topics.selectedSegment = topic.rawValue
        path.stringValue = "  시스템 설정 → 개인정보 보호 및 보안"
        note.textColor = .labelColor
        switch topic {
        case .launch:
            heading.stringValue = "설치하거나 교체한 앱이 열리지 않나요?"
            path.stringValue += " → 보안"
            steps.stringValue = """
            1. 공식 배포 파일이고 변조되지 않았는지 확인하세요. 응용 프로그램에서 Maricode를 한 번 열어 보세요.

            2. Apple이 개발자나 앱의 안전성을 확인할 수 없다고 하면 경고를 닫고 아래 버튼으로 설정을 여세요.

            3. 아래로 스크롤해 Maricode 옆 ‘그래도 열기’를 누르세요. 버튼은 실행 시도 후 약 1시간 동안 표시됩니다. 앱 이름을 다시 확인하고 Mac에서 인증한 뒤 ‘열기’를 누르세요.
            """
            note.stringValue = "손상되었거나 Mac을 손상시킨다는 경고가 뜨면 실행을 중단하세요. 관리되는 Mac에서 승인이 제한되면 관리자에게 문의하세요."
            note.textColor = .systemOrange
        case .files:
            heading.stringValue = "프로젝트를 열거나 저장할 수 없나요?"
            path.stringValue += " → 파일 및 폴더"
            steps.stringValue = """
            1. 파일이 있는 Mac에서 ‘파일 및 폴더’를 여세요. 원격 작업이라면 서버 Mac에서 확인하세요.

            2. 접근을 요청한 Maricode 또는 실행 도구를 펼쳐 필요한 위치만 켜세요. 목록에 없으면 작업 폴더를 다시 선택하세요.

            3. 여전히 안 되면 외장 디스크 연결과 Finder의 ‘정보 가져오기 → 공유 및 사용 권한’을 확인하세요. 재시도 전에 저장·접수 결과를 먼저 확인하세요.
            """
            note.stringValue = "전체 디스크 접근 권한은 기본으로 필요하지 않습니다. AI 도구 승인과 서버의 허용 경로는 별도로 관리합니다."
        case .voice:
            heading.stringValue = "음성으로 입력할 수 없나요?"
            path.stringValue += " → 음성 인식 / 마이크"
            steps.stringValue = """
            1. Mac 앱에서 음성을 쓰려면 입력창의 마이크를 한 번 누르세요. 처음에는 음성 인식, 이어서 마이크 접근을 요청합니다.

            2. 아래 버튼으로 설정을 열고 ‘음성 인식’과 ‘마이크’에서 각각 Maricode를 확인하세요. 목록에 없다면 음성 인식 요청부터 확인하세요.

            3. 앱으로 돌아와 마이크를 다시 누르세요. 원격 웹 앱은 사용 중인 기기의 브라우저와 사이트 권한을 확인하세요.
            """
            note.stringValue = voiceStatus()
        }
    }

    @objc func openSettings() {
        if !open(URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension")!) {
            path.stringValue = "직접 여세요. Apple 메뉴 → 시스템 설정 → 개인정보 보호 및 보안"
        }
    }

    private static func currentVoiceStatus() -> String {
        let speech: String
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: speech = "허용됨"
        case .denied: speech = "거부됨"
        case .notDetermined: speech = "요청 전"
        case .restricted: speech = "제한됨"
        @unknown default: speech = "확인 불가"
        }
        let microphone: String
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: microphone = "허용됨"
        case .denied: microphone = "거부됨"
        case .notDetermined: microphone = "요청 전"
        case .restricted: microphone = "제한됨"
        @unknown default: microphone = "확인 불가"
        }
        return "이 Mac의 Maricode 권한     음성 인식  \(speech)    ·    마이크  \(microphone)"
    }
}
