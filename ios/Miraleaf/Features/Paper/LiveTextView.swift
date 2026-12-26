import SwiftUI
import UIKit

/// A text file's source as a live document: what is typed here goes out letter by letter, what others type comes in
/// under the caret without moving it, and their carets are drawn in their colours with their names — the web app's
/// source editor, on a phone. The view's text and the document change together (CollabHub), so offsets agree.
struct LiveTextView: UIViewRepresentable {
    /// The document's text now.
    let text: String
    var tools: WritingTools?
    var editable = true
    var fontSize: CGFloat = 13
    /// The type to set it in when it is not a source file: a paragraph of the page, in the page's own type.
    var font: UIFont?
    /// A block inside a page takes the height of its text and leaves the scrolling to the page.
    var scrolls = true
    /// Running text: the keyboard may correct it as it does elsewhere (quotes and dashes stay as typed: they are LaTeX's).
    var prose = false
    var focusOnAppear = false
    var peers: [Peer] = []
    /// Typed here: `remove` UTF-16 units deleted at `start`, `insert` put there; and the whole text after it.
    var onEdit: (Int, Int, String, String) -> Void = { _, _, _, _ in }
    /// The caret or selection here (anchor, head); nil when the editor is left.
    var onSelect: (Int?, Int?) -> Void = { _, _ in }
    /// An input method started or finished composing (what arrives meanwhile must wait).
    var onCompose: (Bool) -> Void = { _ in }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        if let tools { view.inputAccessoryView = tools.bar(for: view) }
        view.backgroundColor = .clear
        view.font = font ?? .monospacedSystemFont(ofSize: fontSize, weight: .regular)
        view.textColor = UIColor(Theme.ink)
        // Source is written as it is typed: no corrections, no curly quotes, no dashes made of hyphens.
        view.autocorrectionType = prose ? .default : .no
        view.autocapitalizationType = .none
        view.spellCheckingType = prose ? .default : .no
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.keyboardDismissMode = .interactive
        view.isScrollEnabled = scrolls
        view.alwaysBounceVertical = scrolls
        view.textContainerInset = scrolls ? UIEdgeInsets(top: 12, left: 10, bottom: 80, right: 10) : UIEdgeInsets(top: 2, left: 0, bottom: 2, right: 0)
        if !scrolls {
            view.textContainer.lineFragmentPadding = 0
            // A name over a caret on the first line stands above the view.
            view.clipsToBounds = false
            view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        }
        if font != nil {
            // A paragraph is set with the page's leading.
            let style = NSMutableParagraphStyle()
            style.lineSpacing = 4.5
            let attributes: [NSAttributedString.Key: Any] = [.font: view.font!, .foregroundColor: UIColor(Theme.ink), .paragraphStyle: style]
            view.attributedText = NSAttributedString(string: text, attributes: attributes)
            view.typingAttributes = attributes
        } else {
            view.text = text
        }
        context.coordinator.known = text as NSString
        if focusOnAppear {
            DispatchQueue.main.async {
                view.becomeFirstResponder()
                view.selectedRange = NSRange(location: (view.text as NSString).length, length: 0)
            }
        }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        if font == nil, view.font?.pointSize != fontSize {
            view.font = .monospacedSystemFont(ofSize: fontSize, weight: .regular)
            view.textStorage.addAttribute(.font, value: view.font!, range: NSRange(location: 0, length: view.textStorage.length))
        }
        if view.isEditable != editable { view.isEditable = editable }
        view.isFindInteractionEnabled = scrolls
        context.coordinator.apply(text, to: view)
        context.coordinator.drawPeers(peers, in: view)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard !scrolls, let width = proposal.width, width.isFinite, width > 0 else { return nil }
        return CGSize(width: width, height: ceil(uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height))
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: LiveTextView
        /// What the document holds: the view's text whenever nothing is being composed.
        var known: NSString = ""
        private var composing = false
        private var marks: [UIView] = []

        init(_ parent: LiveTextView) { self.parent = parent }

        /// The one stretch in which two texts differ: where it starts, how much of the first it replaces, and with what.
        private func change(from old: NSString, to new: NSString) -> (start: Int, remove: Int, insert: String)? {
            if old.isEqual(to: new as String) { return nil }
            var prefix = 0
            while prefix < old.length, prefix < new.length, old.character(at: prefix) == new.character(at: prefix) { prefix += 1 }
            var suffix = 0
            while suffix < old.length - prefix, suffix < new.length - prefix, old.character(at: old.length - 1 - suffix) == new.character(at: new.length - 1 - suffix) { suffix += 1 }
            while prefix > 0, prefix < old.length, UTF16.isTrailSurrogate(old.character(at: prefix)) { prefix -= 1 }
            while suffix > 0, UTF16.isTrailSurrogate(old.character(at: old.length - suffix)) { suffix -= 1 }
            return (prefix, old.length - prefix - suffix, new.substring(with: NSRange(location: prefix, length: new.length - prefix - suffix)))
        }

        /// What others typed: written into the view where it changed, the caret kept on the letter it was on.
        func apply(_ text: String, to view: UITextView) {
            guard !composing else { return }
            let next = text as NSString
            guard let edit = change(from: view.text as NSString, to: next) else { known = next; return }
            let selection = view.selectedRange
            let range = NSRange(location: edit.start, length: edit.remove)
            let inserted = (edit.insert as NSString).length
            view.textStorage.replaceCharacters(in: range, with: NSAttributedString(string: edit.insert, attributes: view.typingAttributes))
            let move = { (position: Int) -> Int in
                position >= range.location + range.length ? position + inserted - range.length : position > range.location ? range.location + inserted : position
            }
            let from = move(selection.location)
            known = next
            view.selectedRange = NSRange(location: from, length: max(0, move(selection.location + selection.length) - from))
            if !parent.scrolls { view.invalidateIntrinsicContentSize() }
        }

        func textViewDidChange(_ view: UITextView) { reconcile(view) }

        func textViewDidChangeSelection(_ view: UITextView) {
            // A composition given up leaves no change behind, only a caret.
            if composing, view.markedTextRange == nil { reconcile(view) }
            // While one types, the caret moves before the letter is reported: it is told after the letter (reconcile),
            // in the text it counts in. Told before, it would be a place in the text without that letter.
            guard !composing, known.isEqual(to: view.text) else { return }
            report(view)
        }

        private func report(_ view: UITextView) {
            guard view.isFirstResponder else { return }
            let selection = view.selectedRange
            parent.onSelect(selection.location, selection.location + selection.length)
        }

        func textViewDidEndEditing(_ view: UITextView) { parent.onSelect(nil, nil) }

        /// Sends what was typed. While an input method composes, nothing is sent and nothing comes in; when it has
        /// finished, what it left is sent first, and what waited is let in after it.
        private func reconcile(_ view: UITextView) {
            if view.markedTextRange != nil {
                if !composing { composing = true; parent.onCompose(true) }
                return
            }
            let now = view.text as NSString
            if let edit = change(from: known, to: now) { parent.onEdit(edit.start, edit.remove, edit.insert, now as String) }
            known = now
            if !parent.scrolls { view.invalidateIntrinsicContentSize() }
            if composing { composing = false; parent.onCompose(false) }
            report(view)
        }

        /// The others' carets: a bar in each one's colour where they are, with the name over it.
        func drawPeers(_ peers: [Peer], in view: UITextView) {
            marks.forEach { $0.removeFromSuperview() }
            marks = []
            guard !peers.isEmpty else { return }
            // Laid out first: right after letters came in, a place in text that is not laid out yet is reported at the view's corner.
            if let manager = view.textLayoutManager { manager.ensureLayout(for: manager.documentRange) } else { view.layoutManager.ensureLayout(for: view.textContainer) }
            for peer in peers {
                guard let head = peer.head, head <= (view.text as NSString).length, let position = view.position(from: view.beginningOfDocument, offset: head) else { continue }
                let caret = view.caretRect(for: position)
                guard caret.height > 0, caret.minY.isFinite else { continue }
                let color = UIColor(hex: peer.color) ?? .systemIndigo
                let bar = UIView(frame: CGRect(x: caret.minX - 1, y: caret.minY, width: 2, height: caret.height))
                bar.backgroundColor = color
                bar.isUserInteractionEnabled = false
                let label = UILabel()
                label.text = " \(peer.name) "
                label.font = .systemFont(ofSize: 9, weight: .semibold)
                label.textColor = .white
                label.backgroundColor = color
                label.layer.cornerRadius = 3
                label.layer.masksToBounds = true
                label.sizeToFit()
                label.frame.origin = CGPoint(x: min(max(0, caret.minX - 1), max(0, view.bounds.width - label.bounds.width - 4)), y: caret.minY - label.bounds.height + 1)
                label.isUserInteractionEnabled = false
                view.addSubview(bar)
                view.addSubview(label)
                marks.append(contentsOf: [bar, label])
            }
        }
    }
}

extension UIColor {
    /// "#1f6f8b"
    convenience init?(hex: String) {
        var text = hex.trimmingCharacters(in: .whitespaces)
        guard text.hasPrefix("#") else { return nil }
        text.removeFirst()
        if text.count == 3 { text = text.map { "\($0)\($0)" }.joined() }
        guard text.count >= 6, let value = UInt32(text.prefix(6), radix: 16) else { return nil }
        self.init(red: CGFloat((value >> 16) & 0xff) / 255, green: CGFloat((value >> 8) & 0xff) / 255, blue: CGFloat(value & 0xff) / 255, alpha: 1)
    }
}
