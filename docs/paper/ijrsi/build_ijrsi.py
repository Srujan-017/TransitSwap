# -*- coding: utf-8 -*-
"""
Builds the IJRSI manuscript (International Journal of Research and Scientific Innovation, ISSN 2321-2705)
from the TransitSwap IEEE paper, following the journal's own "Submission Guidelines & Article Template":
  A4; margins top 0.75", bottom/left/right 0.42"; header 0.24", footer 0.28", nothing typed in them;
  Times New Roman 12 pt, single spacing, 12 pt before/after, justified; title 18 pt bold centred;
  authors 12 pt bold centred; ABSTRACT 14 pt bold left, 250-300 words; Keywords: 3-5, bold label;
  main headings 14 pt bold UPPERCASE left, NOT numbered; sub-headings 12 pt bold sentence case;
  figures/tables inline, captions "Figure n:" / "Table n:"; references numbered, alphabetical,
  APA style with DOI links; ethics, conflict-of-interest and data-availability statements.

    python docs/paper/ijrsi/build_ijrsi.py          (Word is used only for the PDF preview)

Every number comes from docs/paper/ieee/data/accessibility-paper-data.json (same as the IEEE paper).
"""
import os
import re
import sys
import unicodedata

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from docx import Document  # noqa: E402
from docx.enum.section import WD_SECTION  # noqa: E402,F401
from docx.enum.table import WD_TABLE_ALIGNMENT  # noqa: E402
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_BREAK  # noqa: E402,F401
from docx.oxml import OxmlElement  # noqa: E402
from docx.oxml.ns import qn  # noqa: E402
from docx.shared import Inches, Pt, RGBColor  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
FIG = os.path.join(HERE, "figures")
BIB = os.path.join(HERE, "..", "ieee", "references.bib")
TWO = "--two-column" in sys.argv          # same text, two-column layout
OUT_DOCX = os.path.join(HERE, "TransitSwap_IJRSI_two_column.docx" if TWO else "TransitSwap_IJRSI.docx")
COL_W = 3.45                               # column width in inches (two-column mode)
TEXT_W = 8.27 - 0.42 - 0.42          # usable width in inches

# ----------------------------------------------------------------------------- references (APA 7)
ACCENTS = {r"{\'A}": "Á", r"{\'a}": "á", r"{\'e}": "é", r"{\'E}": "É", r"{\'c}": "ć", r"{\'C}": "Ć",
           r'{\"O}': "Ö", r'{\"o}': "ö", r'{\"u}': "ü", r"{\ss}": "ß", r"{\v{z}}": "ž", r"{\v{s}}": "š",
           r"{\v{S}}": "Š"}
JOURNALS = {"PLoS ONE": "PLOS ONE", "J. Hum. Rights Pract.": "Journal of Human Rights Practice",
            "Jindal Glob. Law Rev.": "Jindal Global Law Review",
            "Soc. Sci. Humanit. Open": "Social Sciences & Humanities Open",
            "Transp. Res. Procedia": "Transportation Research Procedia", "Transport": "Transport",
            "Transp. Policy": "Transport Policy",
            "IEEE Trans. Intell. Transp. Syst.": "IEEE Transactions on Intelligent Transportation Systems",
            "Transp. Sci.": "Transportation Science", "J. Disabil. Policy Stud.": "Journal of Disability Policy Studies",
            "J. Public Transp.": "Journal of Public Transportation",
            "Case Stud. Transp. Policy": "Case Studies on Transport Policy",
            "J. Transp. Geogr.": "Journal of Transport Geography", "Heliyon": "Heliyon",
            "AGILE: GIScience Ser.": "AGILE: GIScience Series", "Ain Shams Eng. J.": "Ain Shams Engineering Journal",
            "Public Transp.": "Public Transport",
            "Transp. Res. Part A, Policy Pract.": "Transportation Research Part A: Policy and Practice",
            "J. Transp. Eng., Part A, Syst.": "Journal of Transportation Engineering, Part A: Systems",
            "Appl. Sci.": "Applied Sciences", "Smart Cities": "Smart Cities", "Mach. Learn.": "Machine Learning",
            "ACM Trans. Recomm. Syst.": "ACM Transactions on Recommender Systems"}
# Crossref lists all seven authors of this article (the .bib had "and others")
FULL_AUTHORS = {"acharya2025osm": "Acharya, Sailesh and Garikapati, Venu M. and Allen, Michael and Lyu, Mingdong and "
                                  "Hoehne, Christopher and Sharda, Shivam and Fitzgerald, Robert"}


def detex(s):
    for a, b in ACCENTS.items():
        s = s.replace(a, b)
    s = s.replace("--", "–").replace("{", "").replace("}", "").replace("\\", "")
    return re.sub(r"\s+", " ", s).strip()


def parse_bib():
    raw = open(BIB, encoding="utf-8").read()
    out = {}
    for m in re.finditer(r"@(\w+)\{(\w+),(.*?)\n\}", raw, re.S):
        _, key, body = m.groups()
        fields = {}
        for fm in re.finditer(r"(\w+)\s*=\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}", body):
            fields[fm.group(1).lower()] = fm.group(2)
        if key in FULL_AUTHORS:
            fields["author"] = FULL_AUTHORS[key]
        out[key] = fields
    return out


def split_authors(a):
    people = []
    for name in re.split(r"\s+and\s+", a):
        name = name.strip()
        if name.startswith("{") and "}" in name:      # {MobilityData} corporate or {Naghdizadegan Jahromi}, Maryam
            pass
        if "," in name:
            fam, given = name.split(",", 1)
        else:
            fam, given = name, ""
        people.append((detex(fam), detex(given)))
    return people


def initials(given):
    parts = []
    for tok in given.split():
        if "-" in tok:
            parts.append("-".join(p[0].upper() + "." for p in tok.split("-") if p))
        elif tok.endswith("."):
            parts.append(tok if len(tok) <= 3 else tok[0] + ".")
        else:
            parts.append(tok[0] + ".")
    return " ".join(parts)


def apa_authors(people):
    names = [f"{fam}, {initials(g)}" if g else fam for fam, g in people]
    if len(names) == 1:
        return names[0]
    return ", ".join(names[:-1]) + ", & " + names[-1]


def cite_name(people, narrative=False):
    fams = [f for f, _ in people]
    amp = "and" if narrative else "&"
    if len(fams) == 1:
        return fams[0]
    if len(fams) == 2:
        return f"{fams[0]} {amp} {fams[1]}"
    return f"{fams[0]} et al."


REFS = parse_bib()
PEOPLE = {k: split_authors(v["author"]) for k, v in REFS.items()}


def ref_runs(key):
    """APA reference as a list of (text, italic) runs."""
    f = REFS[key]
    year = f.get("year", "n.d.")
    title = detex(f["title"]).rstrip(".")
    if key == "gtfs":
        return [("MobilityData. (2026). ", False), ("General Transit Feed Specification (GTFS) reference", True),
                (". Retrieved November 2026, from https://gtfs.org", False)]
    runs = [(f"{apa_authors(PEOPLE[key])} ({year}). {title}. ", False)]
    journal = JOURNALS[detex(f["journal"])]
    runs.append((journal, True))
    vol = f.get("volume")
    if vol:
        runs.append((", ", False))
        runs.append((vol, True))
    if f.get("number"):
        runs.append((f"({f['number']})", False))
    if f.get("pages"):
        runs.append((f", {detex(f['pages'])}", False))
    elif f.get("note", "").startswith("Art. no."):
        runs.append((", Article " + f["note"].replace("Art. no.", "").strip(), False))
    runs.append((f". https://doi.org/{f['doi']}", False))
    return runs


def sort_key(key):
    """APA order: first author's surname, then the following authors' surnames, then year."""
    def norm(x):
        return unicodedata.normalize("NFKD", x).encode("ascii", "ignore").decode().lower()
    return (tuple(norm(f) for f, _ in PEOPLE[key]), REFS[key].get("year", ""))


CITED = set()


def cite(keys, narrative=False):
    keys = [k.strip() for k in keys.split(",")]
    for k in keys:
        if k not in REFS:
            raise SystemExit(f"unknown reference {k}")
        CITED.add(k)
    if narrative:
        k = keys[0]
        return f"{cite_name(PEOPLE[k], True)} ({REFS[k]['year']})"
    items = sorted(keys, key=sort_key)
    return "(" + "; ".join(f"{cite_name(PEOPLE[k])}, {REFS[k]['year']}" for k in items) + ")"


# ----------------------------------------------------------------------------- equations (rendered images)
plt.rcParams["mathtext.fontset"] = "stix"
plt.rcParams["font.family"] = "STIXGeneral"


def equation_lines_png(lines, name):
    """Several lines of mathematics in one image (for narrow columns): each line is rendered on its own at the
    same font size and the images are stacked, left-aligned, with continuation lines indented."""
    from PIL import Image as _Img
    parts = []
    for i, (indent, tex) in enumerate(lines):
        part = equation_png(tex, f"_{name}_{i}.png")
        parts.append((indent, _Img.open(part).convert("RGB")))
    line_h = max(im.height for _, im in parts)
    indent_px = int(0.35 * 600)                            # 0.35 inch at 600 dpi
    width = max((indent_px if ind else 0) + im.width for ind, im in parts)
    out = _Img.new("RGB", (width, line_h * len(parts) + 20 * (len(parts) - 1)), "white")
    y = 0
    for ind, im in parts:
        out.paste(im, (indent_px if ind else 0, y + (line_h - im.height) // 2))
        y += line_h + 20
    path = os.path.join(FIG, name)
    out.save(path, dpi=(600, 600))
    for i in range(len(parts)):
        os.remove(os.path.join(FIG, f"_{name}_{i}.png"))
    return path


def equation_png(tex, name):
    path = os.path.join(FIG, name)
    fig = plt.figure(figsize=(0.01, 0.01))
    fig.text(0, 0, tex, fontsize=13)
    fig.savefig(path, dpi=600, bbox_inches="tight", pad_inches=0.03, transparent=False, facecolor="white")
    plt.close(fig)
    return path


EQ = {
    1: (r"$F_p(r)\ =\ \left[\forall s \in S(r):\ \neg\, g_p(\mathbf{a}_s)\right]\ \wedge\ "
        r"\left[W(r) \leq W_p^{\mathrm{max}}\right]\ \wedge\ \left[p \notin P_c\ \vee\ c(r) \neq \mathrm{HIGH}\right]$"),
    2: (r"$\tilde{x}(r)\ =\ \mathrm{clip}\left(1 - \frac{x(r) - \min_{\mathcal{R}}\, x}"
        r"{\max\left(\max_{\mathcal{R}}\, x - \min_{\mathcal{R}}\, x,\ \delta\right)},\ 0,\ 1\right)$"),
    3: r"$P(i \succ j)\ =\ \sigma\left(\mathbf{w}^{\mathsf{T}}\, \Delta\mathbf{x}\right)$",
}
EQ1_LINES = [(0.0, r"$F_p(r)\ =\ \left[\forall s \in S(r):\ \neg\, g_p(\mathbf{a}_s)\right]$"),
             (0.012, r"$\wedge\ \left[W(r) \leq W_p^{\mathrm{max}}\right]$"),
             (0.012, r"$\wedge\ \left[p \notin P_c\ \vee\ c(r) \neq \mathrm{HIGH}\right]$")]

# ----------------------------------------------------------------------------- document helpers
doc = Document()
sec = doc.sections[0]
sec.page_width, sec.page_height = Inches(8.27), Inches(11.69)
sec.top_margin, sec.bottom_margin = Inches(0.75), Inches(0.42)
sec.left_margin, sec.right_margin = Inches(0.42), Inches(0.42)
sec.header_distance, sec.footer_distance = Inches(0.24), Inches(0.28)

normal = doc.styles["Normal"]
normal.font.name = "Times New Roman"
normal.font.size = Pt(12)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")
pf = normal.paragraph_format
pf.space_before, pf.space_after, pf.line_spacing = Pt(12), Pt(12), 1.0
pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
for s in ("Heading 1", "Heading 2", "Title", "Caption", "List Bullet"):
    try:
        st = doc.styles[s]
        st.font.name = "Times New Roman"
        st.font.color.rgb = RGBColor(0, 0, 0)
        st.element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")
    except KeyError:
        pass

def set_cols(section, n):
    sp = section._sectPr
    for c in sp.findall(qn("w:cols")):
        sp.remove(c)
    cols = OxmlElement("w:cols")
    cols.set(qn("w:num"), str(n))
    cols.set(qn("w:space"), "360")          # 0.25 inch between columns
    sp.append(cols)


def new_section(ncols):
    s_ = doc.add_section(WD_SECTION.CONTINUOUS)
    s_.page_width, s_.page_height = Inches(8.27), Inches(11.69)
    s_.top_margin, s_.bottom_margin = Inches(0.75), Inches(0.42)
    s_.left_margin, s_.right_margin = Inches(0.42), Inches(0.42)
    s_.header_distance, s_.footer_distance = Inches(0.24), Inches(0.28)
    set_cols(s_, ncols)
    return s_


class Wide:
    """In two-column mode, put a figure/table across the full page width."""
    def __enter__(self):
        if TWO:
            new_section(1)

    def __exit__(self, *a):
        if TWO:
            new_section(2)


TOKEN = re.compile(r"(\[@@?[^\]]+\]|\*\*.+?\*\*|\*.+?\*|_\{.+?\}|\^\{(?:[^{}]|\{STAR\})+\})")


def add_text(p, text, size=12, bold=False, italic=False):
    for tok in TOKEN.split(text):
        if not tok:
            continue
        if tok.startswith("[@@"):
            r = p.add_run(cite(tok[3:-1], narrative=True))
        elif tok.startswith("[@"):
            r = p.add_run(cite(tok[2:-1]))
        elif tok.startswith("**"):
            add_text(p, tok[2:-2], size, True, italic)
            continue
        elif tok.startswith("*"):
            add_text(p, tok[1:-1], size, bold, True)
            continue
        elif tok.startswith("_{"):
            r = p.add_run(tok[2:-1])
            r.font.subscript = True
        elif tok.startswith("^{"):
            r = p.add_run(tok[2:-1].replace("{STAR}", "*"))
            r.font.superscript = True
        else:
            r = p.add_run(tok.replace("{STAR}", "*"))
        r.font.size = Pt(size)
        r.bold = bold or r.bold
        r.italic = italic or r.italic


def para(text, align=WD_ALIGN_PARAGRAPH.JUSTIFY, size=12, bold=False, italic=False, before=12, after=12,
         keep_next=False, left_indent=None, first_line=None):
    p = doc.add_paragraph()
    p.alignment = align
    f = p.paragraph_format
    f.space_before, f.space_after, f.line_spacing = Pt(before), Pt(after), 1.0
    f.keep_with_next = keep_next
    if left_indent is not None:
        f.left_indent = Inches(left_indent)
    if first_line is not None:
        f.first_line_indent = Inches(first_line)
    add_text(p, text, size, bold, italic)
    return p


def heading(text):                       # main heading: 14 pt, bold, UPPERCASE, left, not numbered
    return para(text.upper(), align=WD_ALIGN_PARAGRAPH.LEFT, size=14, bold=True, keep_next=True)


def subheading(text):                    # 12 pt, bold, sentence case, left
    return para(text, align=WD_ALIGN_PARAGRAPH.LEFT, size=12, bold=True, keep_next=True)


def bullets(items):
    for it in items:
        p = para("•\t" + it, left_indent=0.3, first_line=-0.25)
        p.paragraph_format.tab_stops.add_tab_stop(Inches(0.3))


FIG_N = [0]
TAB_N = [0]


def figure(fname, caption, width, wide=False):
    if TWO and wide:
        with Wide():
            return figure_body(fname, caption, width)
    if TWO:
        width = min(width, COL_W)
    return figure_body(fname, caption, width)


def figure_body(fname, caption, width):
    FIG_N[0] += 1
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.keep_with_next = True
    p.paragraph_format.space_before, p.paragraph_format.space_after = Pt(12), Pt(6)
    p.add_run().add_picture(os.path.join(FIG, fname), width=Inches(width))
    c = para(f"**Figure {FIG_N[0]}:** {caption}", align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=12)
    return c


def equation(n, height_in):
    from PIL import Image as _Img
    if TWO and n == 1:
        path = equation_lines_png(EQ1_LINES, "eq1_two_column.png")
        height_in = 0.85
    else:
        path = equation_png(EQ[n], f"eq{n}.png")
    width_avail = COL_W if TWO else TEXT_W
    w_px, h_px = _Img.open(path).size
    if height_in * w_px / h_px > width_avail - 0.45:      # leave room for the equation number
        height_in = (width_avail - 0.45) * h_px / w_px
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    ts = p.paragraph_format.tab_stops
    ts.add_tab_stop(Inches(width_avail / 2), WD_TAB_ALIGNMENT.CENTER)
    ts.add_tab_stop(Inches(width_avail - 0.01), WD_TAB_ALIGNMENT.RIGHT)
    p.add_run("\t")
    p.add_run().add_picture(path, height=Inches(height_in))
    r = p.add_run(f"\t({n})")
    r.font.size = Pt(12)


def set_cell_borders(table):
    tbl = table._tbl
    tblPr = tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), "000000")
        borders.append(el)
    tblPr.append(borders)


def table(caption, header, rows, widths, note=None):
    if TWO:
        with Wide():
            return table_body(caption, header, rows, widths, note)
    return table_body(caption, header, rows, widths, note)


def table_body(caption, header, rows, widths, note=None):
    TAB_N[0] += 1
    para(f"**Table {TAB_N[0]}:** {caption}", align=WD_ALIGN_PARAGRAPH.LEFT, before=12, after=6, keep_next=True)
    t = doc.add_table(rows=1 + len(rows), cols=len(header))
    t.alignment = WD_TABLE_ALIGNMENT.LEFT
    t.autofit = False
    set_cell_borders(t)
    for r_i, row in enumerate([header] + rows):
        tr = t.rows[r_i]
        trPr = tr._tr.get_or_add_trPr()
        cs = OxmlElement("w:cantSplit")
        trPr.append(cs)
        if r_i == 0:
            th = OxmlElement("w:tblHeader")
            trPr.append(th)
        for c_i, txt in enumerate(row):
            cell = tr.cells[c_i]
            cell.width = Inches(widths[c_i])
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            f = p.paragraph_format
            f.space_before, f.space_after, f.line_spacing = Pt(2), Pt(2), 1.0
            if r_i < len(rows):
                f.keep_with_next = True
            add_text(p, txt, 12, bold=(r_i == 0))
            if r_i == 0:
                shd = OxmlElement("w:shd")
                shd.set(qn("w:val"), "clear")
                shd.set(qn("w:color"), "auto")
                shd.set(qn("w:fill"), "E7EAF0")
                cell._tc.get_or_add_tcPr().append(shd)
    if note:
        para(note, align=WD_ALIGN_PARAGRAPH.LEFT, italic=True, before=6, after=12)
    else:
        para("", before=0, after=0)
    return t


# ============================================================================ CONTENT
TITLE = ("TransitSwap: Inclusive Multimodal Journey Planning with Profile-Specific Hard Accessibility "
         "Constraints for Riders with Disabilities and Other Mobility Needs")

ABSTRACT = (
    "Mainstream journey planners optimise travel time and treat accessibility, if at all, as a soft preference "
    "or a single trip-level flag, so a rider who cannot climb stairs may still be shown a journey that is "
    "physically impossible for them. This study presents TransitSwap, a multimodal journey planner for metro, "
    "bus, auto-rickshaw and walking trips that enforces accessibility as profile-specific hard constraints for "
    "seven mobility profiles: standard, wheelchair, senior, pregnant, stroller, heavy luggage and reduced "
    "mobility. Constraints over station infrastructure, walking or rolling distance and crowding are applied "
    "before any ranking, and only the remaining routes are ordered by a profile-weighted, optionally "
    "personalised multi-criteria ranker based on pairwise logistic regression. Every excluded route carries a "
    "typed, human-readable reason, and incomplete station data are reported as warnings rather than silently "
    "assumed accessible. The deployed pipeline was evaluated on 520 origin–destination pairs over a synthetic "
    "Bengaluru demonstration network with 41 metro stations and 24 bus stops. Under infrastructure constraints "
    "alone, a shortest-time planner recommended a route that a wheelchair user cannot complete on 35.6% of "
    "trips (95% confidence interval 31.6–39.8%). On 19.2% of trips no step-free route existed at all, and on "
    "every one of them both the shortest-time planner and a soft-scoring planner using identical features "
    "silently returned an unusable journey. Hard constraints removed both failure modes at a median detour of "
    "5.7 minutes for the 17.4% of feasible trips that needed one, added under 0.3 ms per query at the 90th "
    "percentile, and exposed interchange lifts as single points of failure: one lift outage at the main "
    "interchange disconnected 15.7% of wheelchair-feasible trips. The results show that accessibility can be "
    "guaranteed, explained and audited in a journey planner at negligible computational cost.")
KEYWORDS = "Accessible routing, Inclusive mobility, Multimodal journey planning, Hard constraints, Public transport"


def build():
    # ---------------- first page
    para(TITLE, align=WD_ALIGN_PARAGRAPH.CENTER, size=18, bold=True, before=0, after=12)
    para("Srujan V^{1{STAR}}, A L Abhishek^{1}, Shreyas M^{1}, B Anand^{1}, Swati B Patil^{2}",
         align=WD_ALIGN_PARAGRAPH.CENTER, bold=True, before=0, after=6)
    para("^{1}Student, Department of Information Science and Engineering, Don Bosco Institute of Technology, "
         "Bengaluru, Karnataka, India", align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=0)
    para("^{2}Assistant Professor, Department of Information Science and Engineering, Don Bosco Institute of "
         "Technology, Bengaluru, Karnataka, India", align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=6)
    para("E-mail: vsrujan480@gmail.com, abhishek.db23is001@gmail.com, shreyasmganiga@gmail.com, "
         "b.anandvalmiki01@gmail.com, sb.patil@dbit.co.in", align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=0)
    para("{STAR}Corresponding author: Srujan V (vsrujan480@gmail.com)", align=WD_ALIGN_PARAGRAPH.CENTER,
         before=0, after=12)

    para("ABSTRACT", align=WD_ALIGN_PARAGRAPH.LEFT, size=14, bold=True, keep_next=True)
    para(ABSTRACT)
    para("**Keywords:** " + KEYWORDS)
    if TWO:
        new_section(2)

    # ---------------- INTRODUCTION
    heading("Introduction")
    para("Public transport is how millions of urban residents reach work, education and care, but not every "
         "rider can use every route. More than 1.3 billion people worldwide live with disabilities "
         "[@elorduy2025burgos]. The UN Convention on the Rights of Persons with Disabilities was the first major "
         "human-rights treaty with a dedicated accessibility provision, its Article 9, and treats accessibility "
         "as a precondition for full participation in society [@ferri2025embodied, bose2025socialaudit]. In "
         "India, the Rights of Persons with Disabilities Act, 2016 mandates accessibility across public and "
         "private buildings [@bose2025socialaudit], yet fragmented governance and weak accountability still hold "
         "back inclusive urban development [@gupta2026governing], even as Indian cities rapidly build new metro "
         "systems [@kuriakose2025metro]. Problems in using public transport are among the main causes of social "
         "exclusion for people with disabilities [@elorduy2025review], and many older adults also find public "
         "transport difficult to use [@gu2024older]. Beyond permanent disability, many riders are constrained "
         "situationally: pregnant women, parents pushing strollers and travellers with heavy luggage also meet "
         "stairs, missing lifts, long walks and crowded platforms.")
    para("Journey planners rarely model these constraints faithfully. Timetable routing algorithms optimise "
         "arrival time and transfers [@agarwal2024tbtr, grossmann2026flash]; where accessibility is supported, "
         "it is usually reduced to a three-state wheelchair flag per stop or trip in the General Transit Feed "
         "Specification (GTFS) [@gtfs], or added as one more weighted cost term. A weighted term is a "
         "preference, not a guarantee: a sufficiently faster or cheaper route can outscore an accessible one, and "
         "when no accessible route exists a ranker still returns its best, unusable candidate. Wheelchair users "
         "pay a large time penalty to reach the same opportunities over the same network "
         "[@hernandez2023wheelchair], step-free access is far from universal even in major metro systems "
         "[@moran2026stairway, arai2026elevator], and disruptions make accessibility change over time "
         "[@liu2024disruptions].")
    para("This paper argues that feasibility and preference should be separated: requirements a rider cannot "
         "trade away must act as hard constraints applied *before* ranking, and every exclusion must be "
         "explainable. The contributions are as follows.")
    bullets([
        "A profile-specific constraint model for seven mobility profiles over station infrastructure, "
        "walking or rolling distance and crowding, evaluated where a rider boards, alights or transfers, with "
        "open-world handling of missing data and a typed reason for every excluded route.",
        "TransitSwap, an open-source, end-to-end multimodal planner for Bengaluru that applies these constraints "
        "ahead of a profile-floored, optionally personalised ranker, and provides an Accessibility Check panel, "
        "voice-guided navigation and an operator console for live lift-status updates.",
        "A reproducible evaluation on 520 origin–destination (OD) pairs that quantifies how often shortest-time "
        "and soft-scoring policies recommend infeasible routes, the travel-time price of accessibility and "
        "network-wide lift-outage criticality, with infrastructure constraints separated from a data-sensitive "
        "crowd constraint.",
    ])
    para("The rest of the paper reviews related work, formalises the problem, describes the system and the "
         "experimental methodology, reports the results, and discusses implications and limitations before "
         "concluding.")

    # ---------------- RELATED WORK
    heading("Related work")
    subheading("Journey planning")
    para("Trip-based and round-based (RAPTOR-family) algorithms compute Pareto-optimal timetable journeys over "
         "arrival time and transfers on country-scale networks [@agarwal2024tbtr, grossmann2026flash]. "
         "Open-source stacks combine such algorithms with OpenStreetMap network data [@acharya2025osm] and road "
         "routers such as OSRM. Accessibility typically comes from GTFS, whose stop- and trip-level wheelchair "
         "fields encode only “unknown”, “possible” or “not possible” [@gtfs]: no stairs, ramps, lift state or "
         "user-specific thresholds.")
    subheading("Accessible routing")
    para("Recent work personalises pedestrian routing for wheelchair users. [@@naghdizadegan2025sidewalk] "
         "weight sidewalk segments by length and each user’s capabilities, [@@majic2026osm] identify the "
         "OpenStreetMap tags that matter for wheelchair navigation, and [@@ozdemir2025routes] builds an "
         "accessible-route mobile application for a historic city centre. For transit, "
         "[@@moran2026stairway] survey stairs and entrance-to-platform paths at 85 New York subway stations, "
         "and [@@arai2026elevator] show that wheelchair users’ platform travel times in Tokyo are more than "
         "twice those of pedestrians and depend on elevator placement. These efforts address the pedestrian "
         "network, station data or infrastructure planning; they neither plan multimodal transit journeys "
         "across several mobility profiles nor guarantee that recommendations respect a profile’s limits.")
    subheading("Crowding, reliability and personalisation")
    para("Riders attach a real cost to crowding [@fedujwar2024crowding] and change where they wait when given "
         "real-time crowding information [@leprevost2026crowding]; travel-time reliability also shapes route "
         "choice [@zhu2025reliability]. Both are usually folded into a generalised cost. Recent journey planners "
         "personalise criterion weights for each traveller, some inferring them from observed choices "
         "[@bayliss2025maas, mandzuka2026preference], and pairwise learning to rank such as RankNet "
         "[@koppel2025ranknet] fits “chosen over rejected” route pairs naturally. Explanations aim to increase "
         "transparency and trust in recommenders, although their effect depends on the user "
         "[@wardatzky2025explanations].")
    subheading("Research gap and objectives")
    para("Table 1 contrasts the main families of approaches. None of them guarantees that a recommended "
         "multimodal journey is usable by a rider with a specific mobility need, reports an explicit “no "
         "accessible route” outcome, or explains each exclusion. The objectives of this work are therefore to "
         "(i) model accessibility as profile-specific hard constraints, (ii) build a working multimodal planner "
         "that ranks only feasible routes and explains every decision, and (iii) measure, reproducibly, how "
         "often conventional policies recommend unusable routes and what accessibility costs in travel time. "
         "TransitSwap uses personalisation strictly downstream of feasibility: preferences may reorder "
         "accessible routes but never re-admit an inaccessible one.")
    table("Comparison of TransitSwap with existing approaches",
          ["Capability", "GTFS-based timetable planners", "Weighted (soft) accessibility scoring",
           "Pedestrian accessible routing", "TransitSwap"],
          [["Plans multimodal transit journeys", "Yes", "Yes", "No (pedestrian network)", "Yes (metro, bus, auto, walk)"],
           ["Accessibility representation", "Three-state wheelchair flag", "One weighted cost term",
            "Sidewalk attributes and user capability", "Station attributes and profile rules"],
           ["Mobility profiles", "Wheelchair only", "Configurable weights", "Mainly wheelchair", "Seven profiles"],
           ["Recommended route guaranteed usable", "No", "No", "No (weighted)", "Yes (hard constraints)"],
           ["Reason for each excluded route", "No", "No", "Not reported", "Yes (typed reason)"],
           ["Crowding", "Not modelled", "In generalised cost", "Not modelled", "Feasibility rule for sensitive profiles"]],
          [1.85, 1.35, 1.4, 1.4, 1.4])

    # ---------------- PROBLEM FORMULATION
    heading("Problem formulation")
    para("A query consists of an origin *o*, a destination *d* and a mobility profile *p* ∈ *P*, where *P* = "
         "{standard, wheelchair, senior, pregnant, stroller, luggage, reduced mobility}. A candidate generator "
         "returns routes ℛ(*o*, *d*); each route *r* is a sequence of walk, metro, bus or auto-rickshaw legs with "
         "duration *T*(*r*), fare *C*(*r*), walking distance *W*(*r*) and transfer count *K*(*r*). Let *S*(*r*) be "
         "the stations at which the rider boards, alights or transfers; stations passed on board are excluded "
         "because their entrances are never used. Each station *s* has attributes **a**_{s} (lift, ramp, "
         "escalator, step-free entrance and platform, wheelchair accessibility, stair count and overall status), "
         "where every Boolean attribute takes a value in {true, false, unknown}. A route is *feasible* for "
         "profile *p* if and only if")
    equation(1, 0.26)
    para("where *g*_{p} is the profile’s station blocking predicate (Table 2), *W*_{p}^{max} is a walking or "
         "rolling cap (1,200 m for wheelchair, stroller and reduced-mobility users, unbounded otherwise), "
         "*P*_{c} is the set of crowd-sensitive profiles and *c*(*r*) ∈ {LOW, MEDIUM, HIGH} is the route’s "
         "aggregate crowd level. Predicates test only explicit negatives (*false* or *not accessible*); an "
         "unknown attribute never blocks a route but produces a warning, an open-world choice examined in the "
         "Discussion.")
    para("Let ℛ_{p} = {*r* ∈ ℛ : *F*_{p}(*r*)}. If ℛ_{p} is non-empty the planner returns ℛ_{p} ordered by a "
         "profile score *S*_{p}(*r*); otherwise it returns an explicit infeasibility outcome. In both cases every "
         "excluded route keeps a reason whose type is *station*, *walking* or *crowd*. Soft scoring, by contrast, "
         "ranks all of ℛ with an accessibility term inside the score: no weighting guarantees that its top route "
         "satisfies Equation (1), and when ℛ_{p} is empty it still returns an infeasible route.")
    table("Hard constraints per mobility profile",
          ["Profile", "Blocks the route if a visited station…", "Walking cap", "Crowd rule"],
          [["Standard", "—", "—", "—"],
           ["Wheelchair", "is not accessible; or is not wheelchair accessible; or has stairs with neither lift "
                          "nor ramp; or lacks step-free entrance, lift and ramp; or has a non-step-free platform; "
                          "or has stairs and a ramp but no lift or confirmed step-free platform", "1.2 km", "Yes"],
           ["Stroller", "is not accessible; or has more than 20 stairs with neither lift nor ramp", "1.2 km", "Yes"],
           ["Reduced mobility", "is not accessible; or has more than 15 stairs and no step-free entrance, lift or "
                                "ramp", "1.2 km", "No"],
           ["Senior, pregnant, luggage", "is not accessible and has more than 35 stairs", "—", "Yes"]],
          [1.55, 3.95, 1.0, 0.9])

    # ---------------- METHODOLOGY
    heading("Methodology")
    subheading("System overview")
    para("Figure 1 summarises the pipeline. TransitSwap is a React/TypeScript web client backed by an "
         "Express/TypeScript application programming interface and a MongoDB database; without a database the "
         "backend degrades to seeded demonstration data, the mode used in the experiments. Hard constraints act "
         "before ranking, and every exclusion keeps a typed reason.")
    figure(wide=True, fname="fig_pipeline.png", caption="TransitSwap pipeline. Hard constraints act before ranking; the crowd rule runs "
           "after enrichment because crowd estimates are computed per candidate. Every exclusion keeps a typed "
           "reason.", width=7.2)
    subheading("Candidate generation")
    para("Candidates come from four fixed journey patterns (for example walk–metro–walk and walk–metro–auto) and "
         "from a bounded multi-criteria label search over a stop graph with in-vehicle edges along each metro "
         "line and bus route, walking transfers up to 600 m and auto-rickshaw egress legs of 0.5–8 km. The search "
         "is capped at six hops, three transfers, 1,500 iterations and a 300-label queue, returning at most eight "
         "candidates; an exact Pareto filter over (*T*, *C*, *W*, *K*) is then applied to the union. Stations are "
         "reachable within 2 km (metro) or 1.2 km (bus) of each endpoint, road legs use OSRM over OpenStreetMap "
         "[@acharya2025osm], and waits derive from each line’s headway. The search trades completeness for "
         "guaranteed termination and is not a RAPTOR or trip-based implementation "
         "[@agarwal2024tbtr, grossmann2026flash].")
    subheading("Infrastructure constraints")
    para("The predicates in Table 2 are deliberately graded, from strict for wheelchair users to permissive for "
         "senior, pregnant and luggage riders, who otherwise rely on warnings and ranking weights. Each surviving "
         "route also receives a transparent 0–100 accessibility score (points for step-free entrance and "
         "platform, lift, ramp, escalator, tactile paving, few stairs and accessible toilets; unknown values earn "
         "partial credit) adjusted for stairs, walking and transfers. An operator console edits station records; "
         "marking a lift *broken* sets the lift and wheelchair-access attributes to false and the status to *not "
         "accessible*, which takes effect on the next query.")
    subheading("Crowd constraint")
    para("A per-station estimate blends recent rider reports (70%) with a historical table (30%). The table "
         "reading used is the station’s reading nearest in time on the same day type, accepted only within two "
         "hours of the time of travel; if none qualifies there is no historical estimate, and a missing estimate "
         "never blocks a route. The route level *c*(*r*) is the rounded mean over the stations in *S*(*r*) that "
         "have data. Because estimates exist only after enrichment, the crowd rule runs as a second filter for "
         "the wheelchair, senior, pregnant, stroller and luggage profiles; reduced mobility is exempt, and for "
         "other profiles a HIGH estimate yields a warning only.")
    subheading("Ranking and personalisation")
    para("Each feasible route maps to nine features in [0, 1]: time, fare, walking, reliability, accessibility, "
         "crowding, weather, missed-connection risk and transfers. Lower-is-better quantities use relative "
         "min–max normalisation over the candidate set with a minimum spread *δ* (10 min, INR 20, 500 m or one "
         "transfer):")
    equation(2, 0.50)
    para("The score is *S*_{p}(*r*) = Σ_{k} *w*_{p,k} *x̃*_{k}(*r*), with profile presets that emphasise what "
         "each group cares about (for example an accessibility weight of 0.50 for wheelchair users and a walking "
         "weight of 0.35 for pregnant riders). Once at least five pairwise comparisons have been recorded from a "
         "user’s route choices, weights are personalised by pairwise logistic regression on the feature "
         "differences Δ**x** = **x**_{i} − **x**_{j} between chosen and rejected routes:")
    equation(3, 0.24)
    para("The model is trained by batch gradient descent with *L*_{2} regularisation and non-negative weights, "
         "in the spirit of pairwise learning to rank [@koppel2025ranknet]. A profile floor then raises the "
         "crowding, walking and accessibility weights back to at least the profile preset, so personalisation can "
         "sharpen but never dilute a profile’s safety-relevant sensitivity. Ranking only ever sees ℛ_{p}.")
    subheading("Interface and explanations")
    para("The recommended route carries an *Accessibility Check* panel listing its aggregate status, per-station "
         "status, warnings (for example unverified lift data, stair counts, rolling distance above 700 m and HIGH "
         "crowding) and data source. Plain-language “why recommended” tags appear only when the underlying claim "
         "is verified against the candidate set [@wardatzky2025explanations]. When ℛ_{p} is empty, the rider "
         "receives an explicit “no accessible route” response for the selected profile instead of an unsuitable "
         "journey. A voice-guided navigation mode narrates each leg with the Web Speech API and adapts its "
         "phrasing to the profile (“wheel toward” for wheelchair users). Figure 2 shows the deployed prototype.")
    figure(wide=True, fname="fig_screens.png", caption="The deployed TransitSwap prototype: (a) ranked multimodal routes on the map, (b) "
           "live navigation, (c) excluded routes, each with a typed reason, and (d) a verified “why recommended” "
           "explanation for a wheelchair user.", width=5.6)
    subheading("Experimental setup")
    para("**Network and data.** The experiments use TransitSwap’s seeded Bengaluru demonstration network: three "
         "metro lines with 41 stations and two interchanges (Majestic and RV Road), ten bus routes with 24 stops, "
         "and 65 station accessibility records (29 accessible, 27 partially accessible, 6 not accessible and 3 "
         "unknown). Station names are real, but coordinates are approximate and all accessibility, crowd and "
         "timetable attributes are synthetic; no station was surveyed. The historical crowd table holds 16 "
         "records for 14 stations. Under Table 2, 12 stations restrict wheelchair users, 6 restrict stroller and "
         "reduced-mobility users and 2 restrict senior, pregnant and luggage users.")
    para("**Origin–destination pairs.** The system’s 22 curated benchmark scenarios, spanning all three lines, "
         "both interchanges and bus-only and mixed-mode corridors, are combined with 500 pairs sampled uniformly "
         "without replacement (fixed seed) from ordered station and stop pairs at least 2 km apart; each endpoint "
         "is displaced 150–400 m at a random bearing so that trips start at an address rather than a platform. Of "
         "the 522 pairs, 520 yield at least one candidate (2,147 candidates; median four per pair).")
    para("**Policies compared.** *Time* selects the fastest candidate, as a time-optimising planner would. *Soft* "
         "ranks all candidates with TransitSwap’s own profile weights and features; infeasible candidates keep "
         "their worst-case accessibility score of zero but remain eligible, a deliberately strong soft baseline. "
         "*Hard* (TransitSwap) applies Equation (1) and then ranks ℛ_{p}. Two constraint variants are reported: "
         "*infrastructure* (station rule and walking cap) and *deployed* (adding the crowd rule), at a weekday "
         "08:30 peak and a 14:30 off-peak time.")
    para("**Evaluation metrics.** The *infeasible-recommendation rate* is the share of OD pairs whose recommended "
         "route violates Equation (1), split into *avoidable* cases (a feasible route existed) and *silent "
         "failures* (no feasible route existed). The study also reports the share of pairs with no feasible route "
         "(with Wilson 95% intervals), the *price of accessibility* (extra minutes of the fastest feasible route "
         "over the fastest route), the completeness of exclusion reasons and the per-query cost. For lift "
         "criticality, the operator’s *lift broken* transformation is applied to each of the 35 lift-equipped "
         "stations in turn, and wheelchair-feasible pairs that become disconnected or whose recommendation "
         "changes are counted.")
    para("**Implementation and reproducibility.** The experiments call the production services in their deployed "
         "order, use a deterministic offline road-leg model (great-circle distance × 1.2) instead of live OSRM, "
         "run without a database and pin the system clock, because crowd estimates depend on the time of day. "
         "They ran on a laptop (AMD Ryzen 5 7520U, 8 GB RAM, Node.js 20); scripts in the public repository "
         "regenerate every number, table and figure, identically apart from timings.")

    # ---------------- RESULTS
    heading("Results")
    subheading("Worked example")
    para("Table 3 shows one evaluation query with the engine’s verbatim reasons. The fastest candidate (A) "
         "alights at Indiranagar, which is not wheelchair accessible, and the direct route (B) alights at "
         "Trinity, which is marked not accessible; a third candidate (C) would require 2.3 km of rolling. "
         "TransitSwap recommends D, which rides past both stations to MG Road, an accessible station, and "
         "completes the trip by auto-rickshaw only four minutes slower than A, the route a time-optimal planner "
         "would have returned. Because pass-through stations are never constrained, this kind of “ride past and "
         "double back” alternative is found automatically.")
    table("Worked example: wheelchair query from an address near Hoodi Metro to one near Trinity Metro",
          ["Route", "Transit legs", "Min", "Roll (m)", "Outcome and engine reason (verbatim)"],
          [["A", "Metro Hoodi–Indiranagar, then auto", "23", "346",
            "Excluded, station: “Indiranagar Metro is explicitly not wheelchair accessible.”"],
           ["B", "Metro Hoodi–Trinity", "25", "568", "Excluded, station: “Trinity Metro is marked not accessible.”"],
           ["C", "Metro Hoodi–Halasuru", "44", "2,275",
            "Excluded, walking: “This route requires 2275m of walking/rolling, exceeding the 1200m limit for this "
            "profile.”"],
           ["D", "Metro Hoodi–MG Road, then auto", "27", "346", "Recommended; all visited stations accessible"]],
          [0.65, 1.9, 0.6, 0.85, 3.4],
          note="Walks to and from the stations are included in the times but not listed. A time-optimal planner "
               "returns A. Under the crowd rule at the 08:30 peak, D is also excluded (MG Road’s historical crowd "
               "record is HIGH) and the rider receives an explicit “no accessible route” response.")
    subheading("Infeasible recommendations")
    para("Table 4 reports the results under infrastructure constraints. A time-optimising planner recommends a "
         "route that a wheelchair user cannot complete on 35.6% of trips (95% CI 31.6–39.8%): 85 of these 185 "
         "cases are avoidable, because an accessible route existed but was slower, and 100 are silent failures "
         "on the 19.2% of trips with no step-free route at all. The soft scorer avoids every avoidable case for "
         "wheelchair, stroller and reduced-mobility users, whose presets weight accessibility heavily "
         "(0.35–0.50), yet fails silently on every trip without a feasible route. For senior, pregnant and "
         "luggage users, whose accessibility weights are lower (0.20–0.30), it also makes 4–9 avoidable errors. "
         "The hard policy makes no infeasible recommendation by construction, and a replication of the deployed "
         "controller confirmed zero violations in every profile–trip evaluation. All 1,189 wheelchair exclusions "
         "(55.4% of candidates) carried a typed, non-empty reason naming the violating station and attribute or "
         "the excess distance.")
    table("Infeasible recommendations under infrastructure constraints (n = 520 OD pairs)",
          ["Profile", "Excluded candidates (%)", "No feasible route (%)", "Time (a/s)", "Soft (a/s)", "Hard"],
          [["Wheelchair", "55.4", "19.2", "35.6 (85/100)", "19.2 (0/100)", "0"],
           ["Stroller", "42.7", "9.0", "17.3 (43/47)", "9.0 (0/47)", "0"],
           ["Reduced mobility", "42.7", "9.0", "17.3 (43/47)", "9.0 (0/47)", "0"],
           ["Senior", "7.7", "1.3", "3.7 (12/7)", "2.9 (8/7)", "0"],
           ["Pregnant", "7.7", "1.3", "3.7 (12/7)", "3.1 (9/7)", "0"],
           ["Luggage", "7.7", "1.3", "3.7 (12/7)", "2.1 (4/7)", "0"],
           ["Standard", "0.0", "0.0", "0.0 (0/0)", "0.0 (0/0)", "0"]],
          [1.6, 1.3, 1.25, 1.25, 1.2, 0.8],
          note="Values for Time, Soft and Hard are infeasible-recommendation rates (%). a/s: number of OD pairs "
               "with an avoidable violation (a feasible route existed) / a silent failure (no feasible route "
               "existed). Weekday 08:30; at 14:30 only Soft differs, for senior (2.5), pregnant (2.7) and luggage "
               "(1.9) riders.")
    subheading("Effect of the crowd constraint")
    para("Adding the crowd rule (Figure 3) has no effect at 14:30, when only two stations have readings and both "
         "are MEDIUM, but at the 08:30 peak it raises the share of trips without a feasible route from 19.2% to "
         "41.5% for wheelchair users and from 1.3% to 17.9% for senior, pregnant and luggage users, for whom 86% "
         "of peak-hour exclusions are crowd-driven; reduced-mobility users, exempt from the rule, are unaffected. "
         "The size of this effect reflects data rather than behaviour: the crowd table holds one or two readings "
         "for each of only 14 stations. Under the deployed constraints soft scoring also degrades: avoidable "
         "violations rise to 27.6% of feasible wheelchair trips at peak for the time policy and to 10.2% for the "
         "soft scorer. The crowd rule further interacts with the absence of a walking cap for seniors: at peak, "
         "the 90th-percentile walking distance of their recommendations rises by about half, from 972 m to "
         "1,425 m, as crowded transit options disappear.")
    figure("fig_infeasible.png", "Share of OD pairs with no feasible route (n = 520). Senior, pregnant and "
           "luggage profiles share identical rules and are shown as one row; the standard profile is never "
           "constrained (0%).", 5.8)
    subheading("Price of accessibility")
    para("Hard constraints seldom cost much time (Figure 4). Under infrastructure constraints, 17.4% of "
         "wheelchair trips with a feasible route need a slower route than the fastest overall, with a median "
         "penalty of 5.7 minutes (interquartile range 3.5–9.6 minutes, 90th percentile 18.6 minutes); averaged "
         "over all feasible wheelchair trips the penalty is 1.8 minutes. Stroller and reduced-mobility users need "
         "a detour on 8.2% of trips (median 4.9 minutes) and senior, pregnant and luggage users on 2.3% (median "
         "9.6 minutes). Feasible routes are not longer to roll: wheelchair recommendations have a median rolling "
         "distance of 435 m and never exceed the 1.2 km cap.")
    figure("fig_detours.png", "Price of accessibility under infrastructure constraints: extra time of the "
           "fastest feasible route over the fastest route, for trips where it is positive. Boxes show quartiles, "
           "whiskers the 5th–95th percentiles and dots individual trips.", 5.8)
    subheading("Lift-outage criticality")
    para("Figure 5 ranks stations by the wheelchair trips that a single lift outage disconnects. Thirty of the "
         "35 lift-equipped stations affect at least one trip, but the impact is concentrated: both interchanges "
         "top the ranking, an outage at Majestic disconnecting 66 of 420 wheelchair-feasible trips (15.7%) and "
         "rerouting 56 more, and one at RV Road disconnecting 52 (12.4%). The five most critical stations account "
         "for 41.7% of all single-outage disconnections. Such a ranking can prioritise lift maintenance, outage "
         "communication and new lift placement [@arai2026elevator], and because station updates affect the next "
         "query, the same computation can run continuously on live disruption feeds [@liu2024disruptions].")
    figure("fig_lifts.png", "Lift-outage criticality: wheelchair-feasible trips disconnected or rerouted when a "
           "single station’s lift is marked broken (infrastructure constraints, top 10 of 35 lift-equipped "
           "stations).", 6.0)
    subheading("Transparency and computational cost")
    para("Every exclusion in every condition carried a typed, human-readable reason (all 166–1,649 exclusions per "
         "constrained profile and condition). The open-world policy keeps uncertainty visible: 28.6% of "
         "wheelchair recommendations carry an “unverified lift” or “incomplete data” warning, against about 8% "
         "for other profiles. Accessibility evaluation takes a median of 0.03–0.06 ms per query (90th percentile "
         "at most 0.28 ms) against 10.5 ms for candidate generation, and the full 22-scenario benchmark runs at "
         "11 ms (median) and 13 ms (95th percentile) per scenario. For the unconstrained standard profile the "
         "ranker agrees with the shortest-time choice on 95% of curated scenarios, and zeroing any single "
         "non-time feature changes the top route on 9–27% of them: for unconstrained riders TransitSwap behaves "
         "much like a time-optimal planner, so the differences above stem from the constraints.")

    # ---------------- DISCUSSION
    heading("Discussion")
    subheading("Hard versus soft constraints")
    para("A well-tuned soft scorer often finds an accessible route when one exists, but its correctness rests on "
         "weight calibration that personalisation may erode, and it degrades as constraints multiply. When no "
         "accessible route exists, any scorer still returns something; only an explicit feasibility check can "
         "answer “none”.")
    subheading("Implications for operators and planners")
    para("The same machinery that protects individual riders also produces evidence for operators. The "
         "lift-criticality ranking identifies the few stations whose single lift carries a large share of "
         "step-free connectivity, which is where maintenance contracts, outage alerts and redundant lifts matter "
         "most. Typed exclusion reasons form an audit trail of where and why the network fails each profile, and "
         "the open-world warnings, attached to 28.6% of wheelchair recommendations, point to the stations whose "
         "accessibility records most need verification.")
    subheading("Validity of the rules")
    para("The thresholds in Table 2 (1.2 km; 15, 20 and 35 stairs) are design assumptions, not clinically "
         "validated limits, and should be set with disability organisations and, ideally, per rider. The "
         "wheelchair rule blocks a station whose platform is recorded as not step-free and does not accept a ramp "
         "in place of a lift where stairs remain, but it relies on the recorded attributes being right; the "
         "senior, pregnant and luggage rules are permissive and rely on warnings. Constraints are evaluated at "
         "boarding, alighting and transfer stations, so sidewalk barriers between stops, the focus of pedestrian "
         "routing work [@majic2026osm, naghdizadegan2025sidewalk, ozdemir2025routes], are not modelled. Treating "
         "unknown attributes as non-blocking avoids discarding most routes on incomplete data but can admit an "
         "inaccessible station; TransitSwap warns instead, and a stricter opt-in policy is straightforward.")
    subheading("Data limitations")
    para("All accessibility, crowd and timetable data are synthetic and coordinates approximate, so absolute "
         "rates are not statements about Bengaluru’s real network. The crowd results depend on a sparse table "
         "(one or two readings for each of 14 stations, so the rule is inactive outside the hours around those "
         "readings); crowd effects are therefore reported separately, and the crowd rule is regarded as a policy "
         "that should be opt-in and backed by real occupancy data. Travel times use an offline road model rather "
         "than live routing.")
    subheading("Absence of a user study")
    para("This work evaluated algorithmic behaviour, not user experience. Participatory evaluation with disabled "
         "riders, older adults and caregivers is the most important next step, together with real GTFS feeds and "
         "station pathway data and validation of the thresholds with the people they protect.")

    # ---------------- CONCLUSION
    heading("Conclusion")
    para("TransitSwap shows that accessibility requirements can be enforced as hard, explainable constraints in a "
         "multimodal journey planner at negligible computational cost. On 520 trips over a demonstration network, "
         "a time-optimal planner would send wheelchair users down an unusable route on more than a third of trips, "
         "and both time-optimal and soft-scoring planners fail silently whenever no accessible route exists. Hard "
         "constraints eliminate both failure modes, usually at a detour of a few minutes, and the same machinery "
         "identifies interchange lifts as single points of failure. Future work will replace the synthetic data "
         "with field-verified station accessibility records and operator timetables, validate the thresholds and "
         "the interface with riders who have mobility needs, and connect live lift-status and occupancy feeds.")

    heading("Acknowledgements")
    para("The authors thank the Department of Information Science and Engineering, Don Bosco Institute of "
         "Technology, Bengaluru, for its support and facilities.")

    heading("Declarations")
    para("**Ethical considerations.** This study did not involve human participants, personal data or animals. "
         "All experiments were run on a synthetic demonstration network.")
    para("**Conflict of interest.** The authors declare that they have no conflict of interest.")
    para("**Funding.** This research received no external funding.")
    para("**Data availability.** The source code, the experiment scripts and the raw experiment output that "
         "regenerate every number, table and figure in this paper are openly available at "
         "https://github.com/Srujan-017/TransitSwap.")
    para("**Use of generative AI.** An AI assistant (Claude, Anthropic) was used to help develop the software, "
         "run and analyse the experiments, and draft and edit this manuscript and its figures; the authors "
         "reviewed and verified all content and take full responsibility for the paper.")

    # ---------------- REFERENCES
    heading("References")
    keys = sorted(REFS, key=sort_key)
    unused = [k for k in keys if k not in CITED]
    if unused:
        raise SystemExit(f"references never cited: {unused}")
    for i, k in enumerate(keys, 1):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        f = p.paragraph_format
        f.left_indent, f.first_line_indent = Inches(0.6), Inches(-0.35)
        f.space_before, f.space_after, f.line_spacing = Pt(6), Pt(6), 1.0
        f.tab_stops.add_tab_stop(Inches(0.6))
        r = p.add_run(f"{i}.\t")
        r.font.size = Pt(12)
        for text, ital in ref_runs(k):
            rr = p.add_run(text)
            rr.font.size = Pt(12)
            rr.italic = ital

    doc.core_properties.title = TITLE
    doc.core_properties.author = "Srujan V; A L Abhishek; Shreyas M; B Anand; Swati B Patil"
    doc.core_properties.subject = "IJRSI manuscript"
    doc.save(OUT_DOCX)
    words = len(ABSTRACT.split())
    print(f"wrote {OUT_DOCX}")
    print(f"abstract: {words} words (IJRSI: 250-300); keywords: {len(KEYWORDS.split(','))} (IJRSI: 3-5); "
          f"figures {FIG_N[0]}, tables {TAB_N[0]}, references {len(keys)}")
    if not 250 <= words <= 300:
        raise SystemExit("abstract outside 250-300 words")


def export_pdf():
    import win32com.client
    word = win32com.client.DispatchEx("Word.Application")
    word.Visible = False
    word.DisplayAlerts = 0
    try:
        d = word.Documents.Open(OUT_DOCX, ReadOnly=True, AddToRecentFiles=False)
        pdf = OUT_DOCX.replace(".docx", ".pdf")
        d.ExportAsFixedFormat(pdf, 17)
        pages = d.ComputeStatistics(2)
        words = d.ComputeStatistics(0)
        d.Close(False)
        print(f"wrote {pdf}: {pages} pages, {words} words")
    finally:
        word.Quit()


if __name__ == "__main__":
    build()
    if "--no-pdf" not in sys.argv:
        export_pdf()
