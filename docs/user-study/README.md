# User study: how to run it

**Who:** 8 to 10 people who travel in Bengaluru, at least 3 of them aged 60 or over. Adults only. Not our team, and not people
who have seen the app before.
**How long:** about 25 minutes each. **Where:** somewhere quiet and seated. Nobody travels anywhere for this.
**You need:** a phone with the live site open, a printed [consent note](consent.md) and [question form](sus-form.md), a pen.

## Before you start

1. Open transit-swap.vercel.app five minutes early, so the server is awake. Stay signed out.
2. Give the person a code: P1, P2, P3... **Never write a name, phone number or photo anywhere.**
3. Let them read the consent note, or read it aloud. Go on only if they agree.
4. Say: "We are testing the app, not you. If something is hard, that is the app's fault. Please think aloud."

## The five tasks

Read each one aloud. Do not point at the screen. After 3 minutes, or if they ask, give one hint.

| # | Say this | Done when |
|---|---|---|
| 1 | "You are at Silk Board and want to go to Majestic. Find a way there, and tell me which one you would take." | They name a route from the results |
| 2 | "Now your grandmother is coming with you. Plan the same trip for both of you." | The results say they are planned for 2 people |
| 3 | "It is raining heavily. Find a way that keeps away from flooding." (Before you start, open Demo Lab, experiment 9, for them.) | They point to the drier route and say why it is first |
| 4 | "You are waiting for the bus and it has not come. What does the app suggest?" (Before you start, open a route that uses a bus.) | They reach "Your Plan B" |
| 5 | "Change the app to Kannada and find the trip planner." | The planner is on screen in Kannada |

For each task write one word: **alone** (no help), **helped** (one hint) or **failed**.

Then give them the [question form](sus-form.md). They fill it in themselves, without discussing it.

## Putting the results in

1. Copy `results-template.csv` to `results.csv`.
2. One line per person: code, age group (`18-39`, `40-59` or `60+`), the five task words, the ten answers (1 to 5), and a short
   comment without anything that identifies them.
3. Run:

```powershell
node scripts/score-user-study.mjs
```

It checks every line, works out the score and updates the Research page. Only totals are shown there.

## What to say to the judges

- The score is the System Usability Scale (SUS, John Brooke, 1996), from 0 to 100. It is not a percentage. Scores around 68 are
  usually described as average.
- 8 to 10 people show the big problems. They are too few to prove a precise score, so say how many people took part.
- Report the result whatever it is, together with what people found hard and what you changed.

The Kannada question form is our own translation and has not been validated. Keep the English and Kannada wording side by side,
as on the form.
