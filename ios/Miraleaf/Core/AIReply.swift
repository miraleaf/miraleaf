import SwiftUI

struct PDFCitation: Decodable {
    let page: Int?
    let figure: String?
    var quote: String?
}

/// 只排版回复，用户输入、引用的原文和修改差异仍按原样显示。
struct AIReply: View {
    private struct Block: Decodable {
        let runs: [Run]?
        let depth: Int
        let quote: Bool
        let marker: String?
        let heading: Int?
        let tex: String?
        let code: String?
        let rule: Bool?
        let table: [[[Run]]]?
    }

    private let source: String
    private let onPDF: ((PDFCitation) -> Void)?
    @ScaledMetric private var size: CGFloat

    init(_ source: String, size: CGFloat = 16, onPDF: ((PDFCitation) -> Void)? = nil) {
        self.source = source
        self.onPDF = onPDF
        _size = ScaledMetric(wrappedValue: size, relativeTo: .callout)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let blocks = try? ResearchCore.decode("aiBlocks", [source, onPDF != nil], as: [Block].self) {
                ForEach(blocks.indices, id: \.self) { index in
                    let block = blocks[index]
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if block.depth > 0 {
                            Text(block.marker ?? "").font(Theme.sans(size, .semibold))
                                .frame(minWidth: size, alignment: .trailing)
                        }
                        content(block)
                    }
                    .padding(.leading, CGFloat(min(5, max(0, block.depth - 1))) * size + (block.quote ? 10 : 0))
                    .overlay(alignment: .leading) {
                        if block.quote { Rectangle().fill(Theme.ink3).frame(width: 2) }
                    }
                }
            } else { Text(source).font(Theme.sans(size)) }
        }
        .lineSpacing(3).textSelection(.enabled)
        .environment(\.openURL, OpenURLAction { url in
            guard let onPDF, url.scheme == "miraleaf-citation", url.host == "reader",
                  let value = url.query?.removingPercentEncoding,
                  let ref = try? JSONDecoder().decode(PDFCitation.self, from: Data(value.utf8)) else { return .discarded }
            onPDF(ref)
            return .handled
        })
    }

    @ViewBuilder private func content(_ block: Block) -> some View {
        if let tex = block.tex {
            DisplayMath(tex: tex, size: size * 1.1)
        } else if let code = block.code {
            ScrollView(.horizontal) {
                Text(code).font(.system(size: size * 0.9, design: .monospaced)).padding(8)
            }.background(Theme.ink.opacity(0.05), in: RoundedRectangle(cornerRadius: 6))
        } else if let table = block.table {
            ScrollView(.horizontal) {
                Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 5) {
                    ForEach(table.indices, id: \.self) { row in
                        GridRow {
                            ForEach(table[row].indices, id: \.self) { col in
                                InlineText.text(table[row][col], style: .init(size: size, bold: row == 0, interface: true))
                            }
                        }
                        if row == 0 { Divider().gridCellUnsizedAxes(.horizontal) }
                    }
                }
            }
        } else if block.rule == true {
            Divider()
        } else if let runs = block.runs {
            let scale = block.heading.map { $0 <= 2 ? 1.15 : 1.05 } ?? 1
            InlineText.text(runs, style: .init(size: size * scale, bold: block.heading != nil, interface: true))
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
