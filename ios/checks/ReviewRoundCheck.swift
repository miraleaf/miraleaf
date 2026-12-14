// Run from the repository root with Swift installed:
// swiftc ios/Miraleaf/Core/{JSON,ReviewRound}.swift ios/checks/ReviewRoundCheck.swift -o /tmp/check-round && /tmp/check-round
import Foundation

@main
struct ReviewRoundCheck {
    static func main() throws {
        func read(_ body: String) throws -> ReviewRound {
            ReviewRound(try JSONDecoder().decode(JSON.self, from: Data(body.utf8)))
        }
        let seat = #"{"label":"R1","name":"Rigor","status":"done","review":{"summary":"Only one room.","recommendation":"Repeat."}}"#
        let complete = try read("""
            {"status":"done","reviewers":[\(seat)],
             "meta":{"status":"done","review":{"summary":"Pilot only.","actions":[{"text":"Try a second room."}]}}}
            """)
        precondition(complete.status == "done" && complete.summary == "Pilot only.")
        precondition(complete.actions == ["Try a second room."])
        precondition(complete.reports.count == 1 && complete.reports[0].name == "R1 · Rigor")
        precondition(complete.reports[0].verdict == "Repeat.")

        // Old saved rounds can say done even if the chair was interrupted.
        for status in ["done", "error"] {
            let interrupted = try read("""
                {"status":"\(status)","reviewers":[\(seat)],
                 "meta":{"status":"error","error":"Output limit","review":{"summary":"Trunca"}}}
                """)
            precondition(interrupted.status == "error" && interrupted.error == "Output limit")
            precondition(interrupted.summary.isEmpty && interrupted.actions.isEmpty)
            precondition(interrupted.reports.first?.summary == "Only one room.")
        }
        let flat = try read(#"{"status":"done","reviews":[{"text":"Check variance."}],"metaReview":{"summary":"Revise."}}"#)
        precondition(flat.reports.first?.summary == "Check variance." && flat.summary == "Revise.")
        print("Review round checks passed")
    }
}
