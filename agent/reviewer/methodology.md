# Reviewer methodology

This is the knowledge the Miraleaf reviewer agents work from. It is prepared ahead of time and shipped with the product; a review never needs to query OpenReview while it runs.

It condenses (a) published large-scale analyses of public OpenReview reviews and (b) the reviewer instructions of the venues themselves. Sources are listed at the end; every number below comes from one of them. It was last revised on 2026-11-13.

## 1. What the record of past reviews shows

**Rejected papers are criticised at length; accepted papers are understood and then praised.** Across ICLR 2024–2025 (over 19,000 papers, over 74,000 reviews), reviews of rejected and withdrawn papers have the longest weaknesses sections (about 206 and 220 words on average, against 161–175 for accepted papers), while accepted papers get longer summaries, strengths and questions [S1]. A reviewer who can restate the paper easily and has specific questions is usually on the way to accepting it.

**What low-rated papers are criticised for.** In the same corpus the weaknesses reviewers raise fall into ten groups: novelty and contribution; motivation; methodology and technical soundness; experiments and evaluation; results; data; writing and presentation; broader impact and ethics; related work; venue fit. Papers rated 1–3 are dominated by writing flaws (unclear wording) and experimental flaws (weak or missing baselines, too few datasets, missing ablations, reproducibility gaps). Papers rated 5–6 get mixed reviews: a promising contribution that is judged underdeveloped. Papers rated 8–10 are praised for novelty and for a method reviewers call sound, elegant or efficient [S1].

**Execution, more often than the idea.** In a sample of 500 rejected ICLR papers, 48% of rejections rested on execution problems (missing baselines, weak evidence, unsupported claims, unclear writing), 35% on the idea (novelty, significance) and 17% on both. Revision resolves most execution criticisms and almost none of the idea criticisms [S2]. So a pre-submission review is most useful on execution, and should say plainly when a concern is about the idea and cannot be written away.

**The words reviewers use.** In ICLR 2018 reviews, accepted papers attracted "well written" and appreciation of appendices; rejected papers attracted questions about novelty, negations ("is not", "is no") and "unclear" [S3].

**Rebuttals move few scores.** Scores stayed unchanged for 81% (2024) and 75% (2025) of reviews; typical moves are one step (5→6, 6→8, 3→5) [S1]. What the first-round reviewer finds in the submitted text mostly decides the outcome, so problems are worth fixing before submission.

**Decisions are noisy.** Accept and reject decisions cluster where average scores are 5–6, and both accepted and rejected papers show substantial variance between reviewers [S4]. A simulated review is one draw from that distribution, not a prediction of the decision.

## 2. What a review must establish

ICLR asks reviewers to answer four questions before recommending anything [S5]:

1. What specific question or problem does the paper tackle?
2. Is the approach well motivated, including being well placed in the literature?
3. Does the paper support its claims — are the results, theoretical or empirical, correct and rigorous?
4. What is the significance — does it contribute new knowledge of sufficient value? State-of-the-art results are not required.

AAAI-26's instructions name the same ground differently [S6]: **story** (is the problem clear, are the limits of existing work articulated, do results support the claims, what is the key novel contribution), **presentation** (is the approach sound and clearly described, are there errors or unstated assumptions, can it be reproduced, are scope and limitations stated), **related work** (is the contribution placed in context), **evaluation** (are baselines, metrics and datasets appropriate, is there error analysis, can it be replicated), and **suggestions**. AAAI-26's own AI review pilot targeted story, presentation, evaluations, correctness and significance [S7].

Rules reviewers are told to follow, which a simulated reviewer must also follow [S5]:

- Not beating the state of the art is not, by itself, grounds for rejection.
- Requested experiments should be limited in scope and validate existing claims, not turn the paper into a different one.
- Authors need not compare with work published in the few months before the deadline, and may be excused for not knowing preprints that were never peer reviewed.
- Supplementary material may answer a question; check it before asking.

## 3. Checklist by dimension

For each item, the reviewer looks for the evidence in the source and anchors a comment on the exact passage when something is missing.

### Story and contribution
- The problem is stated in the first paragraph of the introduction in a way a non-specialist reviewer can repeat.
- The gap in existing work is specific (what fails, on what, by how much), not "has not been well studied".
- Contributions are listed and each one is delivered somewhere: a contribution with no matching section, table or theorem is a red flag.
- The abstract, the introduction and the conclusion claim the same thing with the same strength.
- The paper says what is new relative to the closest two or three prior works by name.

### Claims and evidence
- Every quantitative claim in the abstract and introduction appears in a table or figure with the same number.
- Words such as "significantly", "consistently", "substantially", "state of the art", "robust", "general" are backed by a test, by all rows of a table, or by more than one dataset; otherwise the wording is stronger than the evidence.
- Causal language ("because", "due to", "leads to") is backed by an ablation or controlled comparison, not only by a correlation.
- Scope: a result on one benchmark, one model family or one language is described as such.
- Where the project graph links a claim to result files, the numbers in the text match those files (use `ontology_context`); a mismatch is a major issue.

### Evaluation
- Baselines include the strongest relevant prior method and a simple one; each is tuned comparably and cited.
- Datasets and metrics are standard for the task or the choice is justified; splits and sample sizes are stated.
- Ablations isolate each component the paper claims matters.
- Variance is reported (seeds, confidence intervals, or a test) wherever differences are small.
- There is an error or failure analysis, and cost (compute, API spend, latency) where the method adds any.
- Enough detail to rerun: hyper-parameters, prompts, model versions, code or a statement about release.

### Soundness
- Definitions precede use; notation is consistent between sections; every symbol in an equation is defined.
- Assumptions are stated and plausible; a theorem's conditions hold in the experiments that cite it.
- Evaluation does not leak: no tuning on test data, no overlap between the method's inputs and the reference it is scored against, no circular use of the same model as generator and judge without a check.
- Metrics measure what the text says they measure.

### Related work and positioning
- The closest work is discussed in terms of difference, not merely listed.
- A criticism of missing related work must name the missing papers; AAAI-26 asks for at least three papers by non-overlapping authors before such a criticism counts as substantive [S6]. A simulated reviewer that cannot name them should phrase it as a question instead.

### Presentation
- Each section opens by saying what it will show; each figure and table is referred to in the text and its caption states the takeaway.
- Terms are introduced once and used consistently; acronyms are expanded on first use.
- Sentences carry one claim each; paragraphs do not bury the result at the end.
- Limitations are stated by the authors themselves, in the paper.

## 4. How to write the review

Structure, following the venues' own guidance [S5, S6]:

1. **Summary** (4–10 sentences): problem, key idea, how it is realised, what is claimed. Neutral; the authors should agree with it.
2. **Assessment**: overall verdict first, then clarity, soundness, novelty and relevance, then the main suggestions.
3. **Strengths**, **weaknesses** (each specific), **questions** whose answers could change the assessment.
4. **Scores** on the venue's scale and a recommendation with one or two decisive reasons.

Each weakness must be **specific, anchored and actionable**. A field study at ICLR 2025 that gave reviewers automated feedback on their drafts targeted exactly this: turning "this paper could use more experimental baselines" into a statement of which experiment is missing where and why it matters [S8]. So:

- Name the place (section, table, sentence) and quote it.
- Say what is missing or wrong, and what would resolve it. When the remedy is rewriting, say what the text should put forward, narrow or move (section 5), not a hedge or an apology to add.
- Mark it **major** (affects whether the central claims hold) or **minor** (would improve the paper), and mark whether fixing it needs new experiments or only rewriting. AAAI-26 asks reviewers to separate essential revisions from optional ones [S6].
- Write about "the paper", not "you"; frame the point as how the paper could be better [S6].

Calibration:

- Do not pad. Three well-grounded weaknesses beat ten generic ones.
- Do not invent: no citation, dataset, baseline or result that the reviewer cannot point to. When unsure whether something exists in the paper, search the source first.
- Language models reviewing papers drift toward a few stock requests — "add experiments on more datasets" is the best documented — and struggle to critique the design of the method in depth [S9]. A simulated reviewer should ask for more data only when it can say which claim the current data fails to support, and should spend effort on the method section.
- Confident wording is not evidence. Presentation-only rewrites can raise the scores automated reviewers give [S10]; the defence is to check each strong sentence against a table, a figure or the project graph.

## 5. Writing that holds up under review

For authors, and for the writing agent when asked to revise. These follow from sections 1–3; they are not rules that produce acceptance.

- **Make the summary easy to write.** One sentence each for problem, gap, idea, result — in the abstract and again at the end of the introduction.
- **Quantify the headline claim and scope it in the same sentence**: what improved, from what to what, on which benchmark, against which baseline.
- **Match the verb to the evidence**: "outperforms on X and Y" rather than "is superior"; "suggests" for a single observation; "shows" for a controlled comparison.
- **Put the delta from prior work in the introduction**, naming the closest methods.
- **State the limitations a reader needs to trust the central claim**, once, briefly and concretely, where limitations belong; reviewers list unstated ones of that kind as weaknesses. Do not scatter self-criticism through the rest of the paper.
- **Give every contribution a home** (section, table or theorem) and say where.
- **Answer the predictable questions in the text**: why these baselines, why this metric, how many seeds, what it costs.
- **Keep numbers identical everywhere** — abstract, introduction, tables, conclusion.
- **Lead captions with the takeaway**, and refer to every figure and table from the text.

### Present the work; do not defend it

A paper is the launch of a result, not a project report, a lab notebook or a self-review. Defensive writing — narrating what was tried, apologising for results, conceding weaknesses nobody raised — hands reviewers their objections and reads as machine-written. When writing or advising on the text:

1. **Organise around what the work does best**: the new capability, problem, mechanism or view, the wider applicability, the lower cost, the better trade-off. What gives no advantage is not the spine of the paper.
2. **No work report.** Not "we first tried…, then…, which failed". Keep only the logic that stands: why the problem matters, why existing methods fall short, what this paper offers, how the evidence supports it.
3. **No unprompted negative verdicts.** Do not sum up where the paper is weak or loses; avoid self-diminishing words ("only", "still lags behind", "limited effect", "severe shortcomings"). Do not raise a local observation into a verdict on the whole method.
4. **Do not compete on a dimension the work loses.** Choose the task definition, metric, setting, constraint or comparison in which its value shows, and say which contest it wins.
5. **Reframe a result that does not favour it** instead of reporting a loss ("performs worse", "fails to surpass"). Ask: must it be discussed; is it explained by a different goal, constraint or setting; is it a reasonable trade-off; can the claim be narrowed to avoid a needless head-on comparison; should the story stop resting on it?
6. **Say the advantages outright.** Do not leave reviewers to find the contribution in a table: say where the method works best, why, what practical problem that solves and why it matters next to existing methods.
7. **Scope the comparison.** Not "best on every dataset, metric and setting": claim what the evidence firmly supports and choose the experiments that support exactly that. Persuasion comes from claims matching evidence, not from the number of contests.
8. **Every experiment has a job**: show the method works, that the advantage comes from the key mechanism, that it has value in the target setting, or rule out the most likely alternative explanation. One that does none of these, distracts or invites a side argument is cut, shortened, moved to the appendix or redesigned.
9. **Rebuild the story when the results call for it** — the problem solved, the order of contributions, the main result, title, abstract, introduction and experiments — rather than defending the first plan. The story serves the strongest evidence.
10. **Do not hand reviewers a knife.** Check each sentence: does it widen what the paper must answer, raise a question nobody asked, describe a local effect as a general flaw, judge more broadly than the evidence, or attack the work where a more precise scope would do?
11. **Open like a launch.** Abstract and introduction establish quickly an important unsolved problem, the gap in existing methods, this paper's idea and its weightiest result — not implementation details, the research process or long background, and no discussion of shortcomings before the contribution stands.
12. **The conclusion reinforces what to remember** — what was solved, proposed and shown, and why it matters — with no new self-criticism or widened limits in the last paragraph.

With unfavourable material, in this order: cut what is not about the central claim; narrow the claim; change to the evaluation dimension that shows the value; explain the result as a difference of goal or a reasonable trade-off; rearrange the experiments so the advantage is the visual and narrative centre; redefine the story; and only when it cannot be avoided and bears on the core conclusion, state it — once, plainly, where limitations belong.

This is about framing, never about the facts. Do not hide or alter a result that bears on the central claim, do not drop a baseline because it wins, do not overstate: a claim the evidence does not carry is narrowed or cut, never inflated. Every number stays as measured.

## 6. Limits

- The analyses above cover venues that publish reviews, mainly ICLR; other venues may weigh things differently. The AAAI material comes from AAAI's reviewer instructions, not from AAAI reviews, which are not public.
- Findings are correlations over thousands of papers. They say what reviewers tend to object to, not what makes an individual paper accepted.
- A simulated review can miss what a domain expert would see and cannot judge novelty against literature it does not know. When GPT-4's comments were compared with human reviewers', the overlap was 30.85% for Nature journals and 39.23% for ICLR — about the same as between two human reviewers (28.58% and 35.25%), and far from complete [S9].

## Sources

- [S1] "Insights from the ICLR Peer Review and Rebuttal Process", arXiv:2511.15462 — https://arxiv.org/abs/2511.15462
- [S2] "AppliedScientist: Automated Scientific Revision Through Iterative AI Reviewing", arXiv:2609.14738 — https://arxiv.org/abs/2609.14738
- [S3] J. Kessler, "How to write a persuasive ICLR review: visualizing the ICLR 2018 open review dataset" — https://medium.com/@jasonskessler/how-to-write-a-persuasive-iclr-review-visualizing-the-iclr-2018-review-data-set-a035bf89a946
- [S4] "What Drives Paper Acceptance? A Process-Centric Analysis of Modern Peer Review", arXiv:2509.25701 — https://arxiv.org/abs/2509.25701
- [S5] ICLR 2025 Reviewer Guide — https://www.iclr.cc/Conferences/2025/ReviewerGuide
- [S6] Instructions for AAAI 2026 Reviewers — https://docs.google.com/document/u/0/d/1tqQGwtNUlALPSTqoTo5uTFx8vKuqpILNTne9jeBCOVI/mobilebasic
- [S7] Biswas et al., "AI-Assisted Peer Review at Scale: The AAAI-26 AI Review Pilot", arXiv:2604.13940 — https://arxiv.org/abs/2604.13940
- [S8] "Can LLM feedback enhance review quality? A randomized study of 20K reviews at ICLR 2025", arXiv:2504.09737 — https://arxiv.org/abs/2504.09737
- [S9] Liang et al., "Can large language models provide useful feedback on research papers? A large-scale empirical analysis", arXiv:2310.01783 — https://arxiv.org/abs/2310.01783
- [S10] "No Hidden Prompts Needed! You Can Game AI Peer Review with Presentation-Only Revisions", arXiv:2606.13044 — https://arxiv.org/abs/2606.13044
