import AppKit

private let pageType = NSPasteboard.PasteboardType("studio.qiushan.workweft-lite.public.page")

@MainActor
private final class PageButton: NSButton, NSDraggingSource {
    weak var strip: TabStrip?
    private let dismiss = NSButton()
    private var tracking: NSTrackingArea?
    private var hovered = false
    private var closable = false

    init(strip: TabStrip) {
        self.strip = strip
        super.init(frame: .zero)
        isBordered = false
        setButtonType(.momentaryChange)
        focusRingType = .exterior
        target = self
        action = #selector(activate)
        wantsLayer = true
        layer?.cornerRadius = 12
        layer?.cornerCurve = .continuous
        dismiss.isBordered = false
        dismiss.title = ""
        dismiss.image = NSImage(systemSymbolName: "xmark", accessibilityDescription: "关闭标签页")?
            .withSymbolConfiguration(.init(pointSize: 9, weight: .semibold))
        dismiss.contentTintColor = .secondaryLabelColor
        dismiss.target = self
        dismiss.action = #selector(closePage)
        dismiss.isHidden = true
        addSubview(dismiss)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func configure(index: Int, title: String, selected: Bool, count: Int) {
        tag = index
        closable = count > 1
        state = selected ? .on : .off
        self.title = title
        toolTip = title
        setAccessibilityLabel(title)
        setAccessibilityValue(selected ? 1 : 0)
        setAccessibilityHelp("第 \(index + 1) 页，共 \(count) 页")
        dismiss.setAccessibilityLabel("关闭 " + title)
        dismiss.toolTip = "关闭 " + title
        refreshSurface()
    }

    override func layout() {
        super.layout()
        dismiss.frame = NSRect(x: 5, y: (bounds.height - 20) / 2, width: 20, height: 20)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseEnteredAndExited, .activeInKeyWindow],
                                  owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    override func mouseEntered(with event: NSEvent) { hovered = true; refreshSurface() }
    override func mouseExited(with event: NSEvent) { hovered = false; refreshSurface() }
    override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); refreshSurface() }

    private func refreshSurface() {
        let selected = state == .on
        dismiss.isHidden = !closable || !(hovered || selected)
        let fill: NSColor = selected && closable ? .controlBackgroundColor :
            (hovered ? NSColor.labelColor.withAlphaComponent(0.055) : .clear)
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.backgroundColor = fill.cgColor
            layer?.borderWidth = selected && closable ? 0.5 : 0
            layer?.borderColor = NSColor.separatorColor.withAlphaComponent(0.20).cgColor
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let style = NSMutableParagraphStyle()
        style.alignment = .center
        style.lineBreakMode = .byTruncatingTail
        let selected = state == .on
        let font = NSFont.systemFont(ofSize: 13, weight: selected ? .semibold : .regular)
        let color: NSColor = selected ? .labelColor : .secondaryLabelColor
        let text = NSAttributedString(string: title, attributes: [.font: font, .foregroundColor: color, .paragraphStyle: style])
        let height = ceil(text.size().height)
        let margin: CGFloat = closable ? 25 : 6
        text.draw(in: NSRect(x: margin, y: floor((bounds.height - height) / 2),
                             width: max(1, bounds.width - margin * 2), height: height))
    }

    @objc private func activate() { strip?.owner?.selectTab(at: tag) }
    @objc private func closePage() { strip?.owner?.closeTab(at: tag) }
    @objc private func split() { strip?.owner?.detachPage(at: tag) }

    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        if closable {
            menu.addItem(withTitle: "移到独立窗口", action: #selector(split), keyEquivalent: "").target = self
        }
        menu.addItem(withTitle: "关闭标签页", action: #selector(closePage), keyEquivalent: "").target = self
        return menu
    }

    override var mouseDownCanMoveWindow: Bool { false }

    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        let point = event.locationInWindow
        while let next = window.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]) {
            if next.type == .leftMouseUp {
                if bounds.contains(convert(next.locationInWindow, from: nil)) { activate() }
                return
            }
            if hypot(next.locationInWindow.x - point.x, next.locationInWindow.y - point.y) < 5 { continue }
            let pasteboard = NSPasteboardItem()
            pasteboard.setString(String(tag), forType: pageType)
            let item = NSDraggingItem(pasteboardWriter: pasteboard)
            let image = NSImage(size: bounds.size, flipped: true) { rect in
                NSColor.controlBackgroundColor.setFill()
                NSBezierPath(roundedRect: rect, xRadius: 10, yRadius: 10).fill()
                self.draw(rect)
                return true
            }
            item.setDraggingFrame(bounds, contents: image)
            beginDraggingSession(with: [item], event: event, source: self)
            return
        }
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        context == .withinApplication ? .move : []
    }
}

@MainActor
final class TabStrip: NSView {
    weak var owner: WorkspaceWindow?
    private var titles: [String] = []
    private var selected = 0
    private var slots: [PageButton] = []
    private let more = NSButton()
    private var available: CGFloat = 600
    private var first = 0
    private var dropEdge: CGFloat? { didSet { needsDisplay = true } }

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 220, height: 32))
        setAccessibilityRole(.tabGroup)
        setAccessibilityLabel("网页标签")
        setContentHuggingPriority(.defaultHigh, for: .horizontal)
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        more.isBordered = false
        more.image = NSImage(systemSymbolName: "chevron.down", accessibilityDescription: "全部标签页")
        more.imagePosition = .imageTrailing
        more.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        more.target = self
        more.action = #selector(choose)
        more.isHidden = true
        addSubview(more)
        registerForDraggedTypes([pageType])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: NSSize {
        NSSize(width: min(available, CGFloat(max(1, titles.count)) * 216), height: 32)
    }

    func fit(windowWidth: CGFloat) {
        let width = max(132, windowWidth - 430)
        guard width != available else { return }
        available = width
        invalidateIntrinsicContentSize()
        needsLayout = true
    }

    func update(titles: [String], selection: Int) {
        guard titles != self.titles || selected != selection else { return }
        let countChanged = titles.count != self.titles.count
        self.titles = titles
        selected = selection
        if countChanged { invalidateIntrinsicContentSize() }
        needsLayout = true
    }

    override func layout() {
        super.layout()
        guard !titles.isEmpty else { return }
        let overflow = CGFloat(titles.count) * 112 > bounds.width && titles.count > 1
        let menuWidth: CGFloat = overflow ? 48 : 0
        let room = max(1, bounds.width - menuWidth - 4)
        let count = overflow ? max(1, Int(room / 112)) : titles.count
        first = min(max(0, titles.count - count), max(selected - count + 1, min(first, selected)))
        while slots.count > count { slots.removeLast().removeFromSuperview() }
        while slots.count < count {
            let button = PageButton(strip: self)
            slots.append(button)
            addSubview(button)
        }
        let width = room / CGFloat(count)
        for (offset, button) in slots.enumerated() {
            let index = first + offset
            button.frame = NSRect(x: 3 + CGFloat(offset) * width, y: 2, width: max(1,width - 2), height: bounds.height - 4)
            button.configure(index: index, title: titles[index], selected: index == selected, count: titles.count)
        }
        more.isHidden = !overflow
        if overflow {
            more.title = String(titles.count)
            more.setAccessibilityLabel("全部 \(titles.count) 个标签页")
            more.toolTip = "全部 \(titles.count) 个标签页"
            more.frame = NSRect(x: bounds.width - menuWidth, y: 0, width: menuWidth, height: bounds.height)
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        if titles.count > 1 {
            NSColor.labelColor.withAlphaComponent(0.065).setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 15, yRadius: 15).fill()
        }
        if let dropEdge {
            NSColor.controlAccentColor.setFill()
            NSRect(x: dropEdge, y: 4, width: 2, height: bounds.height - 8).fill()
        }
    }

    @objc private func choose() {
        let menu = NSMenu()
        for (index, title) in titles.enumerated() {
            let item = menu.addItem(withTitle: title, action: #selector(pick(_:)), keyEquivalent: "")
            item.tag = index
            item.target = self
            item.state = index == selected ? .on : .off
        }
        menu.popUp(positioning: nil, at: NSPoint(x: more.frame.minX, y: -4), in: self)
    }

    @objc private func pick(_ sender: NSMenuItem) { owner?.selectTab(at: sender.tag) }

    private func insertionPoint(_ info: NSDraggingInfo) -> Int {
        let x = convert(info.draggingLocation, from: nil).x
        return slots.first(where: { x < $0.frame.midX })?.tag ?? first + slots.count
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { draggingUpdated(sender) }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard sender.draggingSource is PageButton else { return [] }
        let index = insertionPoint(sender) - first
        dropEdge = index < slots.count ? slots[index].frame.minX - 2 : (slots.last?.frame.maxX ?? 0)
        return .move
    }

    override func draggingExited(_ sender: NSDraggingInfo?) { dropEdge = nil }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        dropEdge = nil
        guard let source = sender.draggingSource as? PageButton, let from = source.strip?.owner, let owner else { return false }
        from.movePage(at: source.tag, to: owner, at: insertionPoint(sender))
        return true
    }
}
