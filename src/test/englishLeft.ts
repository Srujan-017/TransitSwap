import { DEMO_TRIPS } from "../components/planner/DemoTrips"

/** The words of a part of the page that are still English. Names, and the places of the demo trips, stay as they are. */
export function englishLeft(part: HTMLElement): string[] {
  const left: string[] = []
  const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode.textContent ?? ""
    if (DEMO_TRIPS.some((trip) => trip.label === text)) continue
    if (/[A-Za-z]{3,}/.test(text.replace(/TransitSwap|BMTC|BMRCL|OpenStreetMap|OSRM/g, ""))) left.push(text.trim())
  }
  return left
}
