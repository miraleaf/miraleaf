# Contest judge: how a mathematical modelling paper is evaluated

The judge places a paper in an award band after a short read. In COMAP's MCM/ICM there is no pass mark and partial solutions are acceptable; judges are "primarily interested in the team's thought processes, analysis of the problem, modeling approaches, and mathematical methods" [S1]. COMAP's digest of judges' commentaries says a judge has between 5 and 30 minutes depending on the round, and asks whether a triage judge can grasp a paper's significance in 6 to 10 minutes [S3]; a site that recruits triage judges describes three rounds, at least two reads per paper and about 10–15 minutes per read [S4]. China's CUMCM awards rest on four standards: reasonable assumptions (假设的合理性), creative modelling (建模的创造性), correct results (结果的正确性) and clear writing (文字表述的清晰程度) [S5]. In its national review papers are anonymised and read independently by at least two judges (three for undergraduate first-prize candidates) under agreed scoring rules [S6]. Sources were read on 2026-11-22.

## Criteria

### 1. Summary sheet / abstract
- **Wanted:** "The judges place considerable weight on the summary, and winning papers are often distinguished from other papers based on the quality of the summary" [S1]. It says how the problem was modelled, what was learned, and the bottom-line results [S3].
- **Check:** results appear in the summary itself; the approach is a quick overview [S3]; a reader would want the details [S1].
- **Fails when:** it restates the problem or is cut from the introduction [S1]; it lists techniques, narrates chronologically, or says "read inside for results" [S3]. A strong paper can be eliminated early for a weak summary [S3]; judges are unlikely to read much beyond a poor one [S2].

### 2. Restating the problem and answering all of it
- **Wanted:** a restatement of the problem [S1] as the team's interpretation, not a copy; every required part addressed, the answers easy to find [S3].
- **Fails when:** the paper tells what the team knows instead of answering the question; papers missing several elements are eliminated quickly [S3].

### 3. Assumptions with justification
- **Wanted:** "State and justify reasonable assumptions that bear on the problem" [S1]. Final-round papers state assumptions clearly, explain the impact of each and why it is needed, and make none that is never used [S3].
- **Check:** each listed assumption is used later; none assumes away the hard part of the problem [S3].

### 4. Model development
- **Wanted:** an analysis motivating the model, a design of the model, all variables defined [S1]; the team's own modelling, not looked-up equations forced onto the problem [S3]; in CUMCM, creativity [S5].
- **Check:** one model worked through thoroughly, simple first, then refined; algorithms explained in words, not only as code [S3].
- **Fails when:** several half-developed models are listed; formulae appear unexplained; derivations are copied where a citation would do [S3].

### 5. Solution and results
- **Wanted:** "Provide a conclusion and report results explicitly" [S1]; evidence that the code or model ran and produced the output reported [S3]; correct results [S5].
- **Check:** a simulation is run enough times for statistically significant output; recommendations are precise [S3]. In CUMCM the appendix carries complete, runnable source code; missing code, or output that contradicts the paper, can cost eligibility [S7].

### 6. Testing and sensitivity analysis
- **Wanted:** how the model could be tested — "error analysis, sensitivity, and/or stability" [S1]; in CUMCM, analysis and checking of results and model improvement [S5].
- **Check:** how results move under small parameter changes; a baseline or real data for validation; sanity checks [S3].

### 7. Strengths and weaknesses
- **Wanted:** "Discuss any apparent strengths or weaknesses to your model or approach" [S1], in a section of its own, as is sensitivity to assumptions [S3].
- **Fails when:** weaknesses are generic, unrelated to the assumptions.

### 8. Clarity, organisation and sources
- **Wanted:** an "articulate, concise, and organized" solution whose key statements carry the main ideas and results [S1].
- **Check:** figures and tables are referred to and explained, with captions, units and axis labels; notation is not buried in paragraphs [S3]. Sources are cited in the text and listed [S1, S7]; a bare list of books or URLs is not enough [S3].
- **Fails when:** figures are extraneous or the paper padded [S3]; text is copied at length — misconduct in CUMCM [S8].

## Format and length rules

**MCM/ICM, 2027 contest (28 January – 1 February 2027)** [S1, S9]
- 25 pages for the whole submission: summary sheet, solution, reference list, table of contents, notes, appendices, code, problem-specific items.
- Summary sheet on page 1. English, PDF, readable font of at least 12 points.
- Team control number and page number at the top of every page; no names of students, advisor or institution.
- AI use is disclosed with inline citations and references; a "Report on Use of AI Tools" is appended after the solution, has no page limit and is not counted in the 25 pages.

**CUMCM, format norms revised 2026; AI rules on trial from 1 September 2026** [S7, S10]
- The electronic paper starts with the abstract page (title, abstract, keywords; no English translation; in principle one page). The commitment form and number page belong to the printed copy only.
- Body from the next page: no table of contents, at most 30 pages. The appendix is unlimited; it lists the supporting files and all source code, or states "本论文没有用到程序".
- Nothing may reveal the team, school or region.
- An "AI工具使用声明" precedes the references: either that no AI tool was used, or what it was used for, with details in "AI工具使用详情.pdf" in the supporting material.
- Font, size and spacing are not prescribed; regions may add rules.

## What separates the top band from the middle

Middle-band papers build a plausible model and report its output. What lifts a paper, per the judges' digest: a summary containing the results, assumptions each put to use, one model carried through and tested, and an honest account of its limits [S3].

## Sources

- [S1] COMAP, "MCM/ICM Contest Rules, Registration and Instructions" (2027 contest) — https://www.contest.comap.com/undergraduate/contests/mcm/instructions.php
- [S2] COMAP, "MCM/ICM Frequently Asked Questions" — https://contest.comap.com/undergraduate/contests/mcm/faq.php
- [S3] Driscoll et al., "20 Years of Good Advice" (COMAP, "The MCM at 21") — https://contest.comap.com/undergraduate/contests/resources/PDF/20YearsofGoodAdvice.pdf
- [S4] "MCM/ICM Triage" (judge recruitment site; publisher not named) — https://sites.google.com/view/mcm-icm-triage/what-is-mcmicm-triage-judging and https://sites.google.com/view/mcm-icm-triage/frequently-asked-questions
- [S5] 《全国大学生数学建模竞赛章程》(2023年修订稿) — https://www.mcm.edu.cn/html_cn/node/9183046a45d10cedcd4bce2688fc98b3.html
- [S6] 《全国大学生数学建模竞赛全国奖项评阅工作规范》(2023年修订稿) — https://www.mcm.edu.cn/html_cn/node/b1f48689659f0660e80a2d6279d7b37d.html
- [S7] 《全国大学生数学建模竞赛论文格式规范》(2026年修订稿) — https://www.mcm.edu.cn/html_cn/node/4cd596519c9eb9fbd866398f6df0caa3.html
- [S8] 《全国大学生数学建模竞赛参赛规则》(2026年修订稿) — https://www.mcm.edu.cn/html_cn/node/9d8e511fe7a1447b35f53a82c908e2e0.html
- [S9] COMAP, "Use of AI Tools in COMAP Contests" (v102025) — https://www.contest.comap.com/undergraduate/contests/mcm/flyer/Contest_AI_Policy.pdf
- [S10] 《全国大学生数学建模竞赛人工智能工具使用规定》(2026年试行) — https://www.mcm.edu.cn/html_cn/node/fef94648f2836ab6cc81586f4c38512b.html
