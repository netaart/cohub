import AppKit
import CohubCore

@MainActor
final class RecoveryView: NSView {
    private let heading = NSTextField(labelWithString: "")
    private let detail = NSTextField(wrappingLabelWithString: "")
    private let button = NSButton(title: "", target: nil, action: nil)
    private let retry: @MainActor () -> Void

    init(retry: @escaping @MainActor () -> Void) {
        self.retry = retry
        super.init(frame: .zero)
        heading.font = .systemFont(ofSize: 20, weight: .semibold)
        heading.alignment = .center
        detail.font = .systemFont(ofSize: 13)
        detail.textColor = .secondaryLabelColor
        detail.alignment = .center
        button.bezelStyle = .rounded
        button.controlSize = .large
        button.keyEquivalent = "\r"
        button.target = self
        button.action = #selector(retryClicked(_:))
        let stack = NSStackView(views: [heading, detail, button])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 8
        stack.setCustomSpacing(20, after: detail)
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 32),
            detail.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func update(failure: PageFailure, retrying: Bool) {
        let offline = failure == .offline
        heading.stringValue = offline ? L("You’re offline") : L("Can’t reach Cohub")
        detail.stringValue = offline ? L("Cohub reconnects when your network is back.") : L("Check your network or proxy. Cohub keeps trying.")
        button.title = retrying ? L("Connecting…") : L("Try Again")
        button.isEnabled = !retrying
    }

    @objc private func retryClicked(_ sender: Any?) { retry() }
}
