# Kannada review

For a native Kannada speaker, about two hours. Everything the app says in Kannada is in `strings.csv`, one text per line.

1. Open `strings.csv` in Excel or Google Sheets.
2. In **correct?** write `yes` or `no`. If `no`, write the better text in **better wording**. Change nothing else.
3. Keep words in curly brackets, such as `{n}` or `{place}`, exactly as they are: the app fills them in.
4. Prefer the word people say on the street over the formal one. "ಬಸ್" is better than a pure Kannada word nobody uses.
5. Save. In Excel choose **CSV UTF-8 (Comma delimited)**; the plain CSV choice destroys Kannada letters.
6. Please also read the Kannada in `docs/user-study/consent.md` and `docs/user-study/sus-form.md`.

After new texts are added to the app, run this again; finished lines are kept:

```powershell
node scripts/kannada-review.mjs
```
