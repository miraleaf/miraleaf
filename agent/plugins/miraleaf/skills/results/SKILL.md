---
name: results
description: "Experiment runs, figures or tables made by code, or checking the paper's numbers against results."
---
# Experiments, numbers and figures

1. Runs: log what an experiment loop produced with `ontology_log_run` (each run's id, `metrics`, `config`, `status` keep / discard / crash, the `commit` it ran at). A loop's whole log file (results.tsv, CSV, JSON Lines): `log` with its text and name, or `miraleaf log-run --from results.tsv` on the command line. Logging an id again updates it.
2. Figures and generated tables: `put_file` with the file your code made (`data_base64` for an image or a PDF, `text` for a table) and `run`, the run that made it. A person accepts it in Miraleaf; the run then counts it as its artifact. Never retype numbers into a table by hand when the code can write the table.
3. Before rewording a result, `ontology_context` for the passage: the claims there with the runs and metrics behind them.
4. To check the numbers (a fresh context per section is best): for each claim of `ontology_overview` with its evidence, compare every number of its text with the linked metrics — rounding as the text rounds, a gain as the difference of two metrics, a mean not reported from the best seed, wording no stronger than the results — then `claim_check` with `outcome` consistent, inconsistent or unbacked and a `note` saying what you compared. Where it is not consistent, also `add_comment` on the sentence.
5. A number with no run behind it: say so (unbacked); do not invent a run. Only a person confirms a claim, in the Ontology panel.
