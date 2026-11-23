# Field supplement: engineering and computer-science journals

For transactions and journals in engineering and computing (IEEE, ACM, Elsevier, Springer and society journals), including journal versions of conference papers. Read with the common ground above. Every rule comes from a source listed at the end; where the field's habits are not stated in a source, they are written as questions. Last revised 2026-11-22.

## 1. What a journal referee is asked

- IEEE: reviewers assess the quality, validity and originality of the findings, and comment on points such as whether the study is well designed or the results too preliminary. At least two qualified reviewers must evaluate an article before an editor can accept it [G1].
- A machine-learning journal gives its referees this list [G2]:
  - **Goals.** What are the research goals and the task?
  - **Description.** Is the work described in enough detail for others to replicate it? A systems paper must state the principles underlying the system; a theory paper should discuss the practical utility of its results.
  - **Evaluation.** Is the work evaluated adequately, theoretically or empirically? Are all claims clearly articulated and supported by experiments or by analysis? Where appropriate, has it been implemented and shown useful on a significant problem?
  - **Significance.** Is it a significant, technically correct contribution? Is it different enough from prior published work, by these authors or others, to merit a new publication? Is it clear how it advances understanding and why that matters?
  - **Related work and discussion.** Are strengths, limitations and generality discussed in relation to related work? Are predecessors acknowledged?
  - **Clarity.** Could a reader with a background in the field but no special knowledge of the topic follow it? Are goals and contributions stated correctly? Is new terminology justified? Are there examples?

## 2. The journal version of a conference paper

Presenting work at successive stages (workshop, conference, then a fully developed journal article) is accepted practice, on conditions [G3][G4][G5]:

- The earlier publications must be disclosed at submission and cited in the article, and the authors must state very clearly how the new submission differs from them [G3].
- The journal article needs sufficient material beyond the conference paper. IEEE leaves it to each society whether to set a quantitative threshold; the IEEE Communications Society sets none and leaves the judgement to the editorial board [G4]. ACM's programming-languages group puts it as: a revision of a conference paper may appear in a journal if the editor finds significant additional benefit in it [G5].

So there is no universal percentage to apply. Ask instead:

- Is the conference version cited, and does the introduction or a footnote say what is new?
- What is new in substance: a result, a proof that was omitted, an experiment, an analysis, a generalisation? Or only more words and more plots of the same kind?
- Does the added material change or sharpen a conclusion, or could the reader have learned the same from the conference paper?

When the project contains no trace of an earlier version, do not assume one exists; ask.

## 3. Completeness of the evaluation

Do not assume a page limit that would excuse a gap: ask whether the evaluation is complete enough to stand as the full account of the work. The sources above ask whether the claims are supported and the work can be replicated [G1][G2]; the particulars below are questions, not rules:

- Does every claim in the abstract and introduction have a result that backs it?
- Are the baselines the strongest available at submission, tuned with comparable effort, and run on the same data and budget?
- Are results reported with variability (seeds, runs, confidence intervals) and with the cost (time, memory, energy, hardware)?
- Is there an analysis of where the method fails, and of sensitivity to its main parameters?
- For a model or controller: are the assumptions stated, and is there validation beyond simulation, or a clear statement that there is none?
- For a theoretical contribution: are the proofs complete in the paper or its appendix, and are the assumptions needed in practice?
- Can the work be replicated: are data, code, configurations and the details of the experimental setup available or described [G2]? Is there a code availability statement when custom code is central to the claims [G6]?

## 4. Decisions

IEEE's basic decisions are accept, revise and reject; revise is the most common, and authors answer with a point-by-point reply [G1]. One computer-science journal asks its referees to choose among accept, conditional accept, reject with encouragement to revise and resubmit, and reject, and to accompany a conditional accept with a precise list of changes that can easily be checked on resubmission [G2]. In this simulation:

- **minor_revision** corresponds to a conditional accept: give the list of changes, each one checkable.
- **major_revision** is a revision that needs new results or analysis and will go back to the referees.
- **reject_resubmit**: the paper is not acceptable and a revision would amount to a new submission (the core experiment redone, the contribution restated), but the work is worth resubmitting.
- **reject**: the contribution is too small for the journal, already published, or unsound in a way revision would not repair.

## 5. Writing the report

- Separate what must change from what would be nice. Each required change should name the claim it protects.
- Ask for an additional experiment only when you can say which claim fails without it.
- If the paper is a sound extension of a conference paper but the extension is thin, say exactly what additional material would make it a journal contribution.

## Sources

Read on 2026-11-22.

- [G1] IEEE Author Center, "About the peer review process" and "Understanding the decision process" — https://journals.ieeeauthorcenter.ieee.org/submit-your-article-for-peer-review/about-the-peer-review-process/ , https://journals.ieeeauthorcenter.ieee.org/submit-your-article-for-peer-review/understanding-the-decision-process/
- [G2] Journal of Machine Learning Research, "Guidelines for JMLR reviewers" — https://www.jmlr.org/reviewer-guide.html
- [G3] IEEE Author Center, "Submission and peer review policies" (multiple submission and prior publication) — https://journals.ieeeauthorcenter.ieee.org/become-an-ieee-journal-author/publishing-ethics/guidelines-and-policies/submission-and-peer-review-policies/
- [G4] IEEE Communications Society, "Conference paper versus journal paper" — https://comsoc.org/publications/journals/conference-paper-versus-journal-paper
- [G5] ACM SIGPLAN, "Republication policy" — https://www.sigplan.org/Resources/Policies/Republication
- [G6] Nature Portfolio, "Reporting standards and availability of data, materials, code and protocols" — https://www.nature.com/nature-portfolio/editorial-policies/reporting-standards
