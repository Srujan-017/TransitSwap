import type { TextKey } from "./en"

/**
 * Kannada (ಕನ್ನಡ) text for every key in en.ts (5-day plan, phase 6). One file, so the whole translation can be read and
 * corrected in one sitting: edit the Kannada on the right of each line. i18n.test.ts fails if a key from en.ts is missing
 * here. {n}, {time} and the like are values the app fills in: keep them as they are.
 *
 * Written for the exhibition and NOT yet reviewed by a native Kannada speaker from the team — please read it through before
 * the demonstration.
 */
export const kn: Record<TextKey, string> = {
  // ── Navigation ──
  "nav.home": "ಮುಖಪುಟ",
  "nav.plan": "ಪ್ರಯಾಣ ಯೋಜನೆ",
  "nav.saved": "ಉಳಿಸಿದ ಮಾರ್ಗಗಳು",
  "nav.savedShort": "ಉಳಿಸಿದ",
  "nav.history": "ಇತಿಹಾಸ",
  "nav.profile": "ಪ್ರೊಫೈಲ್",
  "nav.judges": "ತೀರ್ಪುಗಾರರಿಗೆ",
  "nav.demoLab": "ಡೆಮೊ ಲ್ಯಾಬ್",
  "nav.demoLabNote": "ಪ್ರತಿ ವೈಶಿಷ್ಟ್ಯವು ನಿಜವಾದ ಫಲಿತಾಂಶವನ್ನು ಹೇಗೆ ಬದಲಿಸುತ್ತದೆ ಎಂದು ನೋಡಿ",
  "nav.research": "ಸಂಶೋಧನೆ",
  "nav.researchNote": "ರ‍್ಯಾಂಕಿಂಗ್ ಮಾದರಿ, ಬೆಂಚ್‌ಮಾರ್ಕ್ ಮತ್ತು ಮೌಲ್ಯಮಾಪನ",
  "nav.signIn": "ಸೈನ್ ಇನ್",
  "nav.signInShort": "ಸೈನ್ ಇನ್",
  "nav.getStarted": "ಪ್ರಾರಂಭಿಸಿ",
  "nav.language": "ಭಾಷೆ",

  // ── Landing ──
  "landing.badge": "ಬೆಂಗಳೂರಿನ ಎಲ್ಲರಿಗೂ ಪ್ರಯಾಣ ಯೋಜಕ · ಸೈನ್ ಅಪ್ ಬೇಕಿಲ್ಲ",
  "landing.headline1": "ಚುರುಕಾಗಿ ಪ್ರಯಾಣಿಸಿ,",
  "landing.headline2": "ಕೇವಲ ವೇಗವಾಗಿ ಅಲ್ಲ",
  "landing.subtitle": "ಮೆಟ್ರೋ, ಬಿಎಂಟಿಸಿ ಬಸ್, ಆಟೋ ಮತ್ತು ನಡಿಗೆ — ಯಾರು ಪ್ರಯಾಣಿಸುತ್ತಿದ್ದಾರೆ, ಮಳೆ ಮತ್ತು ಜನಸಂದಣಿಯನ್ನು ಗಮನಿಸಿ ಯೋಜಿಸಲಾಗಿದೆ, ಪ್ರತಿ ಆಯ್ಕೆಗೂ ಸರಳ ಕಾರಣದೊಂದಿಗೆ. ಕಾಗದದ ಮೇಲಿನ ಚಿಕ್ಕ ದಾರಿ ಮಾತ್ರವಲ್ಲ, ನಿಮಗೆ ಸರಿಹೊಂದುವ ದಾರಿ.",
  "landing.from": "ಎಲ್ಲಿಂದ — ನಿಮ್ಮ ಸ್ಥಳ ಅಥವಾ ವಿಳಾಸ",
  "landing.to": "ಎಲ್ಲಿಗೆ — ಎಲ್ಲಿಗೆ ಹೋಗಬೇಕು?",
  "landing.profile": "ಪ್ರಯಾಣದ ಪ್ರೊಫೈಲ್",
  "landing.find": "ಉತ್ತಮ ಮಾರ್ಗಗಳನ್ನು ಹುಡುಕಿ",
  "landing.orTry": "ಅಥವಾ ಪ್ರಯತ್ನಿಸಿ:",

  // ── Profiles ──
  "profile.standard": "ಸಾಮಾನ್ಯ",
  "profile.wheelchair": "ಗಾಲಿಕುರ್ಚಿ",
  "profile.senior": "ಹಿರಿಯರು",
  "profile.pregnant": "ಗರ್ಭಿಣಿ",
  "profile.stroller": "ಮಗುವಿನ ಬಂಡಿ",
  "profile.luggage": "ಲಗೇಜ್",
  "profile.reduced_mobility": "ಚಲನೆಯ ತೊಂದರೆ",
  "profile.fastest": "ಅತ್ಯಂತ ವೇಗ",
  "profile.cheapest": "ಅತ್ಯಂತ ಅಗ್ಗ",
  "profile.comfort": "ಆರಾಮ",

  // ── Planner ──
  "plan.title": "ನಿಮ್ಮ ಪ್ರಯಾಣವನ್ನು ಯೋಜಿಸಿ",
  "plan.multimodal": "ಬಹು-ವಿಧಾನ",
  "plan.road": "ರಸ್ತೆ ಮಾರ್ಗ",
  "plan.origin": "ಆರಂಭ",
  "plan.destination": "ಗಮ್ಯ",
  "plan.originPlaceholder": "ಆರಂಭದ ಸ್ಥಳವನ್ನು ಹುಡುಕಿ…",
  "plan.destinationPlaceholder": "ಗಮ್ಯವನ್ನು ಹುಡುಕಿ…",
  "plan.swapPlaces": "ಆರಂಭ ಮತ್ತು ಗಮ್ಯವನ್ನು ಅದಲುಬದಲು ಮಾಡಿ",
  "plan.leaveNow": "ಈಗಲೇ ಹೊರಡಿ",
  "plan.departAt": "ಹೊರಡುವ ಸಮಯ",
  "plan.date": "ದಿನಾಂಕ",
  "plan.time": "ಸಮಯ",
  "plan.accessibilityProfile": "ಪ್ರವೇಶಾರ್ಹತೆ ಪ್ರೊಫೈಲ್",
  "plan.findRoutes": "ಮಾರ್ಗಗಳನ್ನು ಹುಡುಕಿ",
  "plan.finding": "ಉತ್ತಮ ಮಾರ್ಗಗಳನ್ನು ಹುಡುಕಲಾಗುತ್ತಿದೆ…",
  "plan.guest": "ನೀವು ಅತಿಥಿಯಾಗಿ ಯೋಜಿಸುತ್ತಿದ್ದೀರಿ.",
  "plan.guestSignIn": "ಸೈನ್ ಇನ್",
  "plan.guestRest": "ಮಾಡಿ — ಸ್ಥಳಗಳು ಮತ್ತು ಪ್ರಯಾಣಗಳನ್ನು ಉಳಿಸಲು, ಮತ್ತು ನೀವು ಇಷ್ಟಪಡುವ ಮಾರ್ಗಗಳನ್ನು TransitSwap ಕಲಿಯಲು.",
  "plan.demoTrips": "ಡೆಮೊ ಪ್ರಯಾಣ ಪ್ರಯತ್ನಿಸಿ",
  "plan.together": "ಒಟ್ಟಿಗೆ ಪ್ರಯಾಣ",
  "plan.addPeople": "ಜನರನ್ನು ಸೇರಿಸಿ",
  "plan.togetherQuestion": "ಬೇರೆಯವರೊಂದಿಗೆ ಪ್ರಯಾಣಿಸುತ್ತಿದ್ದೀರಾ?",
  "plan.people": "{n} ಜನರು",
  "plan.togetherNote": "{n} ಜನರಿಗೆ ಯೋಜನೆ: ಎಲ್ಲರಿಗೂ ಸರಿಹೊಂದುವ ಒಂದು ಮಾರ್ಗ, ಇಡೀ ಗುಂಪಿಗೆ ಪ್ರಯಾಣ ದರದೊಂದಿಗೆ.",
  "plan.maxPeople": "(ಗರಿಷ್ಠ 6 ಜನರು.)",
  "plan.slow": "ಇನ್ನೂ ಕೆಲಸ ನಡೆಯುತ್ತಿದೆ: ಸರ್ವರ್ ಎಚ್ಚರಗೊಳ್ಳುತ್ತಿರಬಹುದು, ಮೊದಲ ಬಾರಿ ಅರ್ಧ ನಿಮಿಷದವರೆಗೆ ಬೇಕಾಗಬಹುದು. ನಿಮ್ಮ ಹುಡುಕಾಟ ಪೂರ್ಣಗೊಳ್ಳುತ್ತದೆ.",

  // ── Companions ──
  "with.senior": "ಹಿರಿಯರು",
  "with.stroller": "ಬಂಡಿಯಲ್ಲಿ ಮಗು",
  "with.wheelchair": "ಗಾಲಿಕುರ್ಚಿ ಬಳಕೆದಾರರು",
  "with.pregnant": "ಗರ್ಭಿಣಿ",
  "with.luggage": "ಭಾರವಾದ ಲಗೇಜ್",
  "with.reduced_mobility": "ಚಲನೆಯ ತೊಂದರೆ",
  "with.standard": "ಇನ್ನೊಬ್ಬ ವಯಸ್ಕರು",

  // ── Results ──
  "res.bestForYou": "ನಿಮಗೆ ಉತ್ತಮ",
  "res.bestForGroup": "ನಿಮ್ಮ ಗುಂಪಿಗೆ ಉತ್ತಮ",
  "res.option": "ಆಯ್ಕೆ {n}",
  "res.otherOptions": "ಇತರ ಆಯ್ಕೆಗಳು ({n})",
  "res.start": "ಪ್ರಯಾಣ ಪ್ರಾರಂಭಿಸಿ",
  "res.swap": "ಬದಲಿಸಿ",
  "res.saveRoute": "ಮಾರ್ಗ ಉಳಿಸಿ",
  "res.saveJourney": "ಪ್ರಯಾಣ ಉಳಿಸಿ",
  "res.signInToSave": "ಉಳಿಸಲು ಸೈನ್ ಇನ್ ಮಾಡಿ",
  "res.steps": "ಹಂತ ಹಂತದ ಪ್ರಯಾಣ",
  "res.segments": "{n} ಹಂತಗಳು",
  "res.why": "ಈ ಮಾರ್ಗ ಏಕೆ?",
  "res.timing": "ಸಮಯ, ಜನಸಂದಣಿ ಮತ್ತು ವರದಿಗಳು",
  "res.show": "ತೋರಿಸಿ",
  "res.hide": "ಮರೆಮಾಡಿ",
  "res.arriveBy": "{time} ಕ್ಕೆ ತಲುಪುತ್ತೀರಿ",
  "res.walk": "{distance} ನಡಿಗೆ",
  "res.changes": "{n} ಬದಲಾವಣೆಗಳು",
  "res.change": "1 ಬದಲಾವಣೆ",
  "res.crowd": "{level} ಜನಸಂದಣಿ",
  "res.est": "ಅಂದಾಜು",
  "res.eachFor": "ತಲಾ ₹{each} · {n} ಜನರು",
  "res.plannedFor": "{n} ಜನರಿಗೆ ಯೋಜಿಸಲಾಗಿದೆ: {who}",
  "res.compareAll": "ಎಲ್ಲಾ 10 ಪ್ರೊಫೈಲ್‌ಗಳನ್ನು ಹೋಲಿಸಿ",
  "res.dataBadge": "ನಿಜ + ಅಂದಾಜು ದತ್ತಾಂಶ",
  "res.floodNear": "{n} ಪ್ರವಾಹ ಸ್ಥಳ(ಗಳು) ಹತ್ತಿರದಲ್ಲಿವೆ",

  // ── Modes ──
  "mode.walk": "ನಡಿಗೆ",
  "mode.bus": "ಬಸ್",
  "mode.metro": "ಮೆಟ್ರೋ",
  "mode.auto": "ಆಟೋ",
  "mode.cab": "ಕ್ಯಾಬ್",
  "mode.accessibleCab": "ಸುಲಭ ಪ್ರವೇಶದ ಕ್ಯಾಬ್",

  // ── Crowd levels ──
  "crowd.LOW": "ಕಡಿಮೆ",
  "crowd.MEDIUM": "ಮಧ್ಯಮ",
  "crowd.HIGH": "ಹೆಚ್ಚು",

  // ── Swap Now ──
  "swap.title": "ಏನು ತಪ್ಪಾಯಿತು?",
  "swap.planB": "ನಿಮ್ಮ ಪರ್ಯಾಯ ಯೋಜನೆ",
  "swap.intro": "ಏನಾಯಿತು ಎಂದು ಒತ್ತಿ. TransitSwap {where} ಇಂದ ಮತ್ತೆ ಯೋಜಿಸುತ್ತದೆ, ಅದನ್ನೇ ತಪ್ಪಿಸಿ.",
  "swap.bus_no_show": "ನನ್ನ ಬಸ್ ಬರಲಿಲ್ಲ",
  "swap.bus_no_show.hint": "ಆ ಬಸ್ ಇಲ್ಲದೆ ಯೋಜಿಸಿ",
  "swap.too_crowded": "ಹತ್ತಲು ತುಂಬಾ ಜನಸಂದಣಿ",
  "swap.too_crowded.hint": "ಬೇರೆಡೆ ಹತ್ತಿ",
  "swap.raining": "ಮಳೆ ಶುರುವಾಯಿತು",
  "swap.raining.hint": "ದೂರದ ನಡಿಗೆ ಬೇಡ, ಪ್ರವಾಹ ತಪ್ಪಿಸಿ",
  "swap.lift_broken": "ಲಿಫ್ಟ್ ಅಥವಾ ಎಸ್ಕಲೇಟರ್ ಕೆಟ್ಟಿದೆ",
  "swap.lift_broken.hint": "ಆ ನಿಲ್ದಾಣ ತಪ್ಪಿಸಿ",
  "swap.road_flooded": "ರಸ್ತೆ ಅಥವಾ ನಿಲ್ದಾಣದಲ್ಲಿ ನೀರು ನಿಂತಿದೆ",
  "swap.road_flooded.hint": "ನೀರನ್ನು ಬಿಟ್ಟು ಹೋಗಿ",
  "swap.running_late": "ನನಗೆ ತಡವಾಗುತ್ತಿದೆ",
  "swap.running_late.hint": "ಈಗ ಅತಿ ವೇಗದ ದಾರಿ",
  "swap.missed_stop": "ನನ್ನ ನಿಲ್ದಾಣ ತಪ್ಪಿತು",
  "swap.missed_stop.hint": "ನಾನಿರುವ ಸ್ಥಳದಿಂದ ಯೋಜಿಸಿ",
  "swap.finding": "ನಿಮ್ಮ ಪರ್ಯಾಯ ಯೋಜನೆ ಹುಡುಕಲಾಗುತ್ತಿದೆ…",
  "swap.another": "ಬೇರೆ ಕಾರಣ ಆರಿಸಿ",
  "swap.use": "ಪರ್ಯಾಯ ಯೋಜನೆ ಬಳಸಿ",
  "swap.none": "ಇಲ್ಲಿಂದ ಬೇರೆ ದಾರಿ ಸಿಗಲಿಲ್ಲ. ಬೇರೆ ಕಾರಣ ಪ್ರಯತ್ನಿಸಿ.",
  "swap.whereNow": "ನೀವು ಈಗ ಇರುವ ಸ್ಥಳ",

  // ── Monsoon mode ──
  "monsoon.title": "ಮಳೆಗಾಲದ ಮೋಡ್",
  "monsoon.known": "ತಿಳಿದ ಸ್ಥಳಗಳು: ಬಿಬಿಎಂಪಿಯ ಪ್ರವಾಹ-ಪೀಡಿತ ಸ್ಥಳಗಳ ಪಟ್ಟಿ (2020-21), ಮಳೆಯಲ್ಲಿ ಮಾತ್ರ ಬಳಕೆ. ಪ್ರಯಾಣಿಕರ ವರದಿಗಳು 3 ಗಂಟೆಗಳ ಕಾಲ ಮಾನ್ಯ.",
  "monsoon.report": "ಪ್ರವಾಹ ವರದಿ ಮಾಡಿ",
  "monsoon.reportAt": "{place} ನಲ್ಲಿ ಪ್ರವಾಹ ವರದಿ ಮಾಡಿ",
  "monsoon.gone": "ನೀರು ಹೋಗಿದೆ",
  "monsoon.signIn": "ಇತರ ಪ್ರಯಾಣಿಕರಿಗಾಗಿ ಪ್ರವಾಹ ವರದಿ ಮಾಡಲು ಸೈನ್ ಇನ್ ಮಾಡಿ",

  // ── Voice search ──
  "voice.start": "ಸ್ಥಳವನ್ನು ಹೇಳಿ",
  "voice.listening": "ಕೇಳುತ್ತಿದೆ…",
  "voice.stop": "ಕೇಳುವುದನ್ನು ನಿಲ್ಲಿಸಿ",
  "voice.unheard": "ಸ್ಥಳ ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.",
  "voice.error": "ಧ್ವನಿ ಹುಡುಕಾಟ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ನೀವು ಸ್ಥಳವನ್ನು ಟೈಪ್ ಮಾಡಬಹುದು.",
}
