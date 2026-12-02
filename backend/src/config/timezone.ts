// TransitSwap plans trips in Bengaluru, so every wall-clock value it reads or prints is India Standard Time: a departure
// typed as "08:45", the hour used for train crowding and bus timetables, "8:50 AM" on a card, "now" when no time is given.
// The server's own time zone must not matter. Hosts such as Render run in UTC, where a typed 08:45 became 08:45 UTC
// (14:15 in India) — so live countdowns, rider reports and "now" were 5 h 30 min out — while a laptop in India hid the
// problem. Setting TZ before any request is handled makes every Date use IST (Node applies a change to process.env.TZ
// immediately). India has no daylight saving, so IST is always UTC+05:30.
export const APP_TIME_ZONE = "Asia/Kolkata"

process.env.TZ = APP_TIME_ZONE
