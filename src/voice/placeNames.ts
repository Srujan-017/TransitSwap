import list from "../data/placeNames.json"

export interface PlaceName { name: string; latitude: number; longitude: number; keys: string[] }
/** A place heard in a sentence: words `start` up to `end` (not included), and how alike they sound (1: the same). */
export interface PlaceHit { id: string; name: string; latitude: number; longitude: number; start: number; end: number; score: number; said: string }

/** At least this alike, and the rider is not asked again. */
export const SURE = 0.9

/** Spelling put aside: "Magestic" and "Majestic", "Kora Mangala" and "Koramangala", "Hoody" and "Hoodi" get the same key. */
export function soundKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "")
    .replace(/g(?=[ei])/g, "j").replace(/ph/g, "p").replace(/([tdbgks])h/g, "$1").replace(/ck/g, "k").replace(/c(?!h)/g, "k").replace(/q/g, "k")
    .replace(/x/g, "ks").replace(/z/g, "s").replace(/w/g, "v").replace(/ee|ea/g, "i").replace(/oo|ou/g, "u").replace(/y/g, "i").replace(/(.)\1+/g, "$1")
}

/** What people call a place when it is not its name on the list. */
export const ALSO_CALLED: Record<string, string[]> = {
  Majestic: ["kempegowda bus stand", "kempegowda bus station", "kempegowda", "city bus stand", "city railway station"],
  "Don Bosco Institute of Technology": ["don bosco college", "don bosco", "dbit"], "KR Puram": ["krishnarajapuram", "krishnarajapura"], "Mysuru Road Metro": ["mysore road"],
  "MG Road Metro": ["mahatma gandhi road"], "Trinity Metro": ["trinity circle"], "Kempegowda International Airport": ["airport", "bangalore airport", "bengaluru airport"],
}

/** Every place the server's search knows (backend/scripts/build-place-names.ts), so this works without the internet. "MG Road" is also "MG Road Metro". */
export const PLACES: PlaceName[] = (list as unknown as Array<[string, number, number]>).map(([name, latitude, longitude]) => (
  { name, latitude, longitude, keys: [...new Set([name, name.replace(/ Metro$/, ""), ...(ALSO_CALLED[name] ?? [])].map(soundKey))] }
))
const hitOf = (place: PlaceName, score: number, said: string, start = 0, end = 0): PlaceHit => (
  { id: `${place.name}@${place.latitude},${place.longitude}`, name: place.name, latitude: place.latitude, longitude: place.longitude, start, end, score, said }
)

/** How many letters must be changed, added or left out to get from one to the other. */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = row
  }
  return previous[b.length]
}

const alike = (a: string, b: string) => (Math.abs(a.length - b.length) > 3 ? 0 : 1 - editDistance(a, b) / Math.max(a.length, b.length))
const bestKey = (key: string, place: PlaceName) => Math.max(...place.keys.map((other) => alike(key, other)))

export const wordsOf = (sentence: string) => sentence.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean)

/** Words that are never a place on their own. */
export const COMMON = new Set(("umm uhh hmm book taxi train call okay hey hello yes yeah well actually maybe there here now today tonight want wants like reach reaching visit leave leaving travel trip route way ride metro auto cab "
  + "take me to my the and need go going want with from at in near for home old years year big bag not much spend late crowd leg broken wife mother "
  + "please how do get reach we are is am i coffee weather today what drop us start by no sorry morning evening half past five city town layout road nagar halli park "
  + "cross circle station bus stand then after hour hours minutes tomorrow the and are our has have can could would should be go").split(" "))
const JOINS = ["to", "from", "and", "the", "please", "at", "with", "by", "for", "my", "is", "are", "we", "us", "me"]
const NEVER_FIRST = new Set([...JOINS, "take", "near"])
const NEVER_LAST = new Set([...JOINS, "in", "on", "i", "a"])
/** The longest name has seven words. */
const MOST_WORDS = 7
/** The shorter the name, the closer it must be: nothing should turn "old" or "hotel" into a place. */
const enough = (letters: number) => (letters <= 5 ? 0.99 : letters <= 7 ? 0.83 : 0.77)

/** The places named in a sentence, in the order they were said. */
export function findPlaces(sentence: string, places: PlaceName[]): PlaceHit[] {
  const words = wordsOf(sentence)
  const found: Array<PlaceHit & { weight: number }> = []
  for (let start = 0; start < words.length; start++) {
    for (let end = start + 1; end <= Math.min(words.length, start + MOST_WORDS); end++) {
      const part = words.slice(start, end)
      if (part.every((word) => COMMON.has(word)) || NEVER_FIRST.has(part[0]) || NEVER_LAST.has(part[part.length - 1])) continue
      const key = soundKey(part.join(""))
      if (key.length < 3) continue
      let best: PlaceName | undefined, score = 0
      for (const place of places) {
        const s = bestKey(key, place)
        if (s > score || (s === score && best && place.name.length < best.name.length)) { best = place; score = s }
      }
      if (best && score >= enough(key.length)) {
        found.push({ ...hitOf(best, score, part.join(" "), start, end), weight: score * score * key.length })
      }
    }
  }
  // The longest and closest matches first; a word belongs to one place only.
  found.sort((a, b) => b.weight - a.weight || b.score - a.score)
  const taken = new Set<number>(), hits: PlaceHit[] = []
  for (const { weight: _weight, ...hit } of found) {
    const mine = words.map((_, i) => i).slice(hit.start, hit.end)
    if (mine.some((i) => taken.has(i))) continue
    mine.forEach((i) => taken.add(i))
    hits.push(hit)
  }
  return hits.sort((a, b) => a.start - b.start)
}

/** The places that sound most like what was said, for "Did you mean …?". */
export function soundsLike(said: string, places: PlaceName[], limit = 3): PlaceHit[] {
  const key = soundKey(said), options: PlaceHit[] = []
  const near = (a: PlaceHit, b: PlaceHit) => Math.abs(a.latitude - b.latitude) < 0.003 && Math.abs(a.longitude - b.longitude) < 0.003
  const closest = places.map((place) => hitOf(place, bestKey(key, place), said)).filter(({ score }) => score >= 0.65)
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length)
  // "Cubbon Park" and "Cubbon Park Metro" are the same spot: one button.
  for (const hit of closest) if (options.length < limit && !options.some((other) => other.name === hit.name || near(other, hit))) options.push(hit)
  return options
}
