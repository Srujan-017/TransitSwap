# TransitSwap — IJRSI manuscript

*TransitSwap: Inclusive Multimodal Journey Planning with Profile-Specific Hard Accessibility Constraints for Riders with Disabilities and Other Mobility Needs*

Prepared for the **International Journal of Research and Scientific Innovation (IJRSI)**, ISSN 2321-2705, RSIS International, following the journal's own *Submission Guidelines & Article Template* (one-column sample format).

| File | What it is |
|---|---|
| `TransitSwap_IJRSI.docx` | **The manuscript to submit** (IJRSI accepts DOC, DOCX or RTF) |
| `TransitSwap_IJRSI.pdf` | PDF preview of the same file (13 pages) |
| `TransitSwap_IJRSI_two_column.docx` / `.pdf` | The same paper in two columns (12 pages): IJRSI typography, full-width title block and abstract, wide figures and tables spanning both columns. Build with `python docs/paper/ijrsi/build_ijrsi.py --two-column`. IJRSI's own two-column sample link is broken (404), so the one-column file matches the template the journal currently publishes. **Submit only one of the two versions.** |
| `IJRSI_Author_Declaration_form.pdf` | The journal's declaration form: print, fill by hand, sign and upload at the final-submission stage |
| `build_ijrsi.py` | Builds the .docx from the paper text (`python docs/paper/ijrsi/build_ijrsi.py`; Word is used only for the PDF preview) |
| `figures/` | Figures 1–5 (Figures 1, 3, 4, 5 are the IEEE paper's figures; Figure 2 shows the deployed app) and the rendered equations |

## IJRSI rules applied (from the journal's template)

* A4; margins top 0.75", bottom/left/right 0.42"; header 0.24", footer 0.28"; nothing typed in the header or footer.
* Times New Roman 12 pt, single spacing, 12 pt before and after each paragraph, justified.
* Title 18 pt bold centred; authors 12 pt bold centred; affiliations centred; e-mail IDs; corresponding author marked \*.
* **ABSTRACT** 14 pt bold, 250–300 words (282); **Keywords:** 3–5 (5), comma-separated.
* Main headings 14 pt bold UPPERCASE, left, **not numbered**; sub-headings 12 pt bold, sentence case.
* Figures and tables inline with text, captions "Figure n:" / "Table n:".
* References: APA style, numbered 1., 2., …, alphabetical by first author, DOI links; in-text citations APA author–date.
* Ethical-considerations, conflict-of-interest and data-availability statements (journal's editorial policy), plus a generative-AI disclosure.

## Content

Same study, data and numbers as the IEEE paper (`docs/paper/ieee/`, data in `docs/paper/ieee/data/accessibility-paper-data.json`, pinned to commit `3f36ef6`), restructured for IJRSI: Introduction (with contributions), Related work (with a comparison table and the research gap and objectives), Problem formulation, Methodology (system design and experimental setup), Results, Discussion (including implications for operators), Conclusion (with future work), Acknowledgements, Declarations, References (25, all 2023–2026).
