import Foundation

/// What of a formula may reach SwiftMath. SwiftMath reads a formula and sets it by recursion, and the app calls it
/// on the main thread while a page is drawn: a formula nested a few hundred deep (under 3 KB of source) overflows
/// the stack, and a long one becomes an image a million points wide. Without limits, anyone who can write into a
/// paper closes the app of everyone who opens it. A formula past a limit is shown as its source, like one
/// SwiftMath cannot read. The limits stand far above what papers hold and far below what breaks.
enum MathLimits {
    /// Unicode scalars of source. Scalars, not characters: one character can be thousands of combining marks,
    /// and SwiftMath adds a character's scalars up in 32 bits, which traps past 4 billion.
    static let length = 4_000
    /// How deep a formula nests, weighed by the stack each kind of level costs SwiftMath: 1 for a brace group or a
    /// font, 2 for an argument that is set on its own (a script, a root, either half of a fraction, an accent, the
    /// inside of `\left…\right`), 4 for a table. `\sqrt{…}` is 3, so sixteen roots inside one another pass; the
    /// deepest of 3,000 formulas from TeX documentation is 21, and the stack gives out several times past the limit.
    static let depth = 48
    /// Points of the image, either way, and its area (at three pixels a point, 2,000,000 pt² are 72 MB).
    static let side: CGFloat = 10_000
    static let area: CGFloat = 2_000_000
    /// Images kept at once, in pt² and in number; past either the store is emptied.
    static let kept: CGFloat = 6_000_000
    static let entries = 4_000

    static func allows(_ latex: String) -> Bool {
        // Bytes first: counted at once, where scalars are walked.
        guard latex.utf8.count <= length * 4, latex.unicodeScalars.count <= length else { return false }
        let read = reading(latex)
        return read.depth <= depth && !read.traps
    }

    static func allows(_ size: CGSize) -> Bool {
        size.width.isFinite && size.height.isFinite && size.width <= side && size.height <= side && size.width * size.height <= area
    }

    /// The source as it is shown in place of a formula, cut where a formula's source may end.
    static func shown(_ tex: String) -> String {
        let text = tex.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.utf8.count > length, text.unicodeScalars.count > length else { return text }
        var cut = String.UnicodeScalarView()
        cut.append(contentsOf: text.unicodeScalars.prefix(length))
        return String(cut) + "…"
    }

    /// How deep this source nests (weighed, counted as far as `limit + 1`), how many calls of SwiftMath's reader
    /// stand inside one another on it (what a check against the reader itself compares), and whether it is a
    /// source SwiftMath stops the app on at any depth.
    static func reading(_ latex: String, upTo limit: Int = depth) -> (depth: Int, calls: Int, traps: Bool) {
        var reader = Reader(text: Array(latex), limit: limit)
        reader.list(one: false, stop: nil, at: Level(calls: 1, weight: 1))
        return (reader.deepest, reader.calls, reader.traps)
    }
}

/// `MTMathListBuilder.buildInternal` of SwiftMath 1.7.3 (the version `Package.resolved` pins) followed step by
/// step without building anything: the same characters taken at the same places, a count in place of each call
/// into itself. It has to be the reader itself and not a count of braces, because arguments nest without them
/// (`\sqrt\sqrt\sqrt x`, `\frac a\frac a\frac a…`, `a\over a\over a…`, `\left(\hat\right)` leaving the bracket
/// open). Where SwiftMath stops with an error this goes on, which can only count more. It knows the commands of
/// 1.7.3 and no others: check it against the reader again before the package moves, since a command that gains
/// an argument there has to gain it here.
private struct Level {
    var calls: Int
    var weight: Int
    func inside(_ weight: Int) -> Level { Level(calls: calls + 1, weight: self.weight + weight) }
}

private struct Reader {
    let text: [Character]
    let limit: Int
    var at = 0
    var deepest = 0
    var calls = 0
    /// The tables being read, innermost last: whether its `\end` was read and the rows it counted (SwiftMath's `currentEnv`).
    var tables: [(ended: Bool, rows: Int)] = []
    /// SwiftMath 1.7.3 would stop the app on this source whatever its depth: a table that counts two rows while
    /// one cell is read (`a \\ x^\\ \\ b`: the script takes the first `\\`) then writes past its rows.
    var traps = false
    /// Inside `\text`, where a space is a character like any other (`spacesAllowed`).
    var spaces = false

    private enum Step { case ends, atom, nothing }

    private static let styles: Set<String> = ["mathnormal", "mathrm", "textrm", "rm", "mathbf", "bf", "textbf", "mathcal", "cal", "mathtt", "texttt", "mathit", "textit", "mit", "mathsf", "textsf",
                                              "mathfrak", "frak", "mathbb", "mathbfit", "bm", "text"]
    private static let accents: Set<String> = ["grave", "acute", "hat", "tilde", "bar", "breve", "dot", "ddot", "check", "vec", "widehat", "widetilde", "overline", "underline"]
    private static let accented = Set<Character>("áéíóúýàèìòùâêîôûäëïöüÿãñõçøåæœß'ÁÉÍÓÚÝÀÈÌÒÙÂÊÎÔÛÄËÏÖÜÃÑÕÇØÅÆŒ")

    private var more: Bool { at < text.count && deepest <= limit }

    /// `buildInternal(oneCharOnly, stopChar:)`.
    mutating func list(one: Bool, stop: Character?, at level: Level) {
        deepest = max(deepest, level.weight)
        calls = max(calls, level.calls)
        while more {
            let ch = text[at]
            at += 1
            if one, ch == "^" || ch == "}" || ch == "_" || ch == "&" {
                at -= 1
                return
            }
            if let stop, ch == stop { return }
            switch ch {
            case "^", "_":
                list(one: true, stop: nil, at: level.inside(2))
            case "{":
                list(one: false, stop: "}", at: level.inside(1))
                if one { return }
            case "}":
                break
            case "\\":
                switch command(stop: stop, at: level) {
                case .ends: return
                case .atom: if one { return }
                case .nothing: break
                }
            case "&":
                if tables.isEmpty { table(at: level) }
                return
            default:
                if one, isAtom(ch) { return }
            }
        }
    }

    /// What follows a backslash: `stopCommand`, `applyModifier`, the font styles, `atomForCommand`, in that order.
    private mutating func command(stop: Character?, at level: Level) -> Step {
        let name = name()
        switch name {
        case "right":
            delimiter()
            return .ends
        case "over", "atop", "choose", "brack", "brace":
            list(one: false, stop: stop, at: level.inside(2))
            return .ends
        case "\\", "cr":
            if tables.isEmpty { table(at: level, row: true) } else { tables[tables.count - 1].rows += 1 }
            return .ends
        case "end":
            guard !tables.isEmpty else { return .nothing }
            environment()
            tables[tables.count - 1].ended = true
            return .ends
        case "limits", "nolimits":
            return .nothing
        case "left":
            delimiter()
            list(one: false, stop: nil, at: level.inside(2))
        case "begin":
            environment()
            table(at: level)
        case "frac", "binom":
            list(one: true, stop: nil, at: level.inside(2))
            list(one: true, stop: nil, at: level.inside(2))
        case "sqrt":
            if at < text.count, text[at] == "[" {
                at += 1
                list(one: false, stop: "]", at: level.inside(2))
            }
            list(one: true, stop: nil, at: level.inside(2))
        case "color", "textcolor", "colorbox":
            colour()
            list(one: true, stop: nil, at: level.inside(2))
        case _ where Self.styles.contains(name):
            let before = spaces
            spaces = name == "text"
            list(one: true, stop: nil, at: level.inside(1))
            spaces = before
        case _ where Self.accents.contains(name):
            list(one: true, stop: nil, at: level.inside(2))
        default:
            // A symbol, or nothing SwiftMath knows (it stops there).
            break
        }
        return .atom
    }

    /// `buildTable`: cell after cell until the table's `\end`, or the end of the source for one that has none.
    /// `row`: it was begun by a `\\` outside any table, which makes what stood before it the first row.
    private mutating func table(at level: Level, row: Bool = false) {
        tables.append((ended: false, rows: row ? 1 : 0))
        var current = row ? 1 : 0
        while more, let table = tables.last, !table.ended {
            list(one: false, stop: nil, at: level.inside(4))
            guard let rows = tables.last?.rows, rows > current else { continue }
            if rows > current + 1 { traps = true }
            current = rows
        }
        tables.removeLast()
    }

    /// `readCommand`.
    private mutating func name() -> String {
        guard at < text.count else { return "" }
        if "{}$#%_| ,>;!\\".contains(text[at]) {
            at += 1
            return String(text[at - 1])
        }
        var name = ""
        while at < text.count, text[at].isLowercase || text[at].isUppercase {
            name.append(text[at])
            at += 1
        }
        return name
    }

    /// SwiftMath's `utf32Char`: the scalars of a character added up.
    private static func sum(_ ch: Character) -> UInt64 { ch.unicodeScalars.reduce(UInt64(0)) { $0 + UInt64($1.value) } }

    private mutating func skipSpaces() {
        while at < text.count {
            let value = Self.sum(text[at])
            guard value < 0x21 || value > 0x7E else { return }
            at += 1
        }
    }

    private mutating func expect(_ ch: Character) -> Bool {
        skipSpaces()
        guard at < text.count, text[at] == ch else { return false }
        at += 1
        return true
    }

    /// `readDelimiter`, after `\left` and `\right`.
    private mutating func delimiter() {
        skipSpaces()
        guard at < text.count else { return }
        at += 1
        if text[at - 1] == "\\" { _ = name() }
    }

    /// `readEnvironment`: `{name}`.
    private mutating func environment() {
        guard expect("{") else { return }
        skipSpaces()
        while at < text.count, text[at].isLowercase || text[at].isUppercase { at += 1 }
        _ = expect("}")
    }

    /// `readColor`: `{name}` or `{#rrggbb}`.
    private mutating func colour() {
        guard expect("{") else { return }
        skipSpaces()
        while at < text.count {
            let ch = text[at]
            guard ch == "#" || (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") else { break }
            at += 1
        }
        _ = expect("}")
    }

    /// Whether `MTMathAtomFactory.atom(forCharacter:)` makes an atom of it, or the reader passes over it.
    private func isAtom(_ ch: Character) -> Bool {
        if spaces, ch == " " { return true }
        if ("\u{0410}"..."\u{044F}").contains(String(ch)) || Self.accented.contains(ch) { return true }
        let value = Self.sum(ch)
        if value < 0x21 || value > 0x7E { return false }
        return !"$%#&~'^_{}\\".contains(ch)
    }
}
