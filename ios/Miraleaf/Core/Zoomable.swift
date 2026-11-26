import SwiftUI
import UIKit

/// Anything, to be looked at closely: pinch to zoom, drag to move, double tap to zoom in on a spot and back.
/// The content is shown at its own size, shrunk to fit the screen when larger and enlarged to fill it when small.
struct Zoomable<Content: View>: UIViewRepresentable {
    var maxScale: CGFloat = 8
    @ViewBuilder var content: Content

    func makeUIView(context: Context) -> ZoomScrollView {
        let controller = UIHostingController(rootView: AnyView(content))
        controller.view.backgroundColor = .clear
        controller.safeAreaRegions = []
        return ZoomScrollView(controller: controller, maxScale: maxScale)
    }

    func updateUIView(_ view: ZoomScrollView, context: Context) {
        view.controller.rootView = AnyView(content)
        view.setNeedsLayout()
    }
}

final class ZoomScrollView: UIScrollView, UIScrollViewDelegate {
    let controller: UIHostingController<AnyView>
    private let maxScale: CGFloat
    private var laidOut = CGSize.zero
    private var natural = CGSize.zero

    init(controller: UIHostingController<AnyView>, maxScale: CGFloat) {
        self.controller = controller
        self.maxScale = maxScale
        super.init(frame: .zero)
        delegate = self
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        bouncesZoom = true
        contentInsetAdjustmentBehavior = .never
        addSubview(controller.view)
        let twice = UITapGestureRecognizer(target: self, action: #selector(doubleTap))
        twice.numberOfTapsRequired = 2
        addGestureRecognizer(twice)
    }

    required init?(coder: NSCoder) { fatalError("not from a nib") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = controller.sizeThatFits(in: CGSize(width: 6000, height: 12000))
        if bounds.size != laidOut || size != natural, bounds.width > 0, size.width > 0, size.height > 0 {
            laidOut = bounds.size
            natural = size
            zoomScale = 1
            controller.view.frame = CGRect(origin: .zero, size: size)
            contentSize = size
            let fit = min(bounds.width / size.width, bounds.height / size.height)
            minimumZoomScale = min(1, fit)
            maximumZoomScale = max(maxScale, fit * 4)
            // What is small fills the screen (up to three times its size); what is large is shrunk to be seen whole.
            zoomScale = min(fit, 3)
        }
        centre()
    }

    private func centre() {
        let horizontal = max(0, (bounds.width - contentSize.width) / 2)
        let vertical = max(0, (bounds.height - contentSize.height) / 2)
        contentInset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { controller.view }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { centre() }

    @objc private func doubleTap(_ tap: UITapGestureRecognizer) {
        let fit = min(min(bounds.width / max(natural.width, 1), bounds.height / max(natural.height, 1)), 3)
        if zoomScale > fit * 1.3 { setZoomScale(fit, animated: true); return }
        let target = min(maximumZoomScale, fit * 2.6)
        let point = tap.location(in: controller.view)
        let size = CGSize(width: bounds.width / target, height: bounds.height / target)
        zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
    }
}
