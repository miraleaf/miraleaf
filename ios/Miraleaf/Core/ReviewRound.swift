import Foundation

/// The API keeps a seat's identity and progress outside its report. Earlier
/// responses also used flat reports under reviews and metaReview.
struct ReviewRound {
    struct Report {
        let name: String
        let summary: String
        let verdict: String
        let error: String

        init(_ seat: JSON) {
            let body = seat.review.keys.isEmpty ? seat : seat.review
            name = [seat.label.text, first(seat, ["name", "reviewer", "persona", "title"])]
                .filter { !$0.isEmpty }.joined(separator: " · ")
            summary = first(body, ["summary", "text", "review"])
            verdict = first(body, ["recommendation", "decision", "score", "rating"])
            error = seat.error.text
        }
    }

    let status: String
    let error: String
    let summary: String
    let actions: [String]
    let reports: [Report]

    init(_ round: JSON) {
        let chair = round.meta.exists ? round.meta : round.metaReview
        let seats = round.reviewers.exists ? round.reviewers.list : round.reviews.list
        let failed = chair.status.text == "error" || seats.contains { $0.status.text == "error" }
        status = round.status.text == "done" && failed ? "error" : round.status.text
        error = round.error.text.isEmpty ? chair.error.text : round.error.text
        // A failed chair may have returned just the beginning of a sentence.
        let complete = !chair.status.exists || chair.status.text == "done"
        let report = chair.review.exists ? chair.review : chair
        summary = complete ? first(report, ["summary", "text", "decision"]) : ""
        actions = complete ? report.actions.list.map { $0["text"].text }.filter { !$0.isEmpty } : []
        reports = seats.map(Report.init)
    }
}

private func first(_ value: JSON, _ keys: [String]) -> String {
    for key in keys where !value[key].text.isEmpty { return value[key].text }
    return ""
}
