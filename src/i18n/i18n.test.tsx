import { describe, it, expect, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { AxiosError, type InternalAxiosRequestConfig } from "axios"
import { en } from "./en"
import { kn } from "./kn"
import { I18nProvider, translate, useT } from "./I18nProvider"
import LanguageSwitch from "../components/LanguageSwitch"
import TravellersPicker from "../components/planner/TravellersPicker"
import MonsoonBanner from "../components/multimodal/MonsoonBanner"
import NearbyTransit from "../components/multimodal/NearbyTransit"
import SegmentTimeline from "../components/multimodal/SegmentTimeline"
import api, { type ApiError } from "../services/api"
import type { MultimodalRoute } from "../types/multimodal"

/**
 * Kannada (5-day plan, phase 6): every English key has a Kannada text with the same {values}, the switch changes the screen,
 * sets <html lang> and is remembered, and a key Kannada lacks falls back to English instead of showing nothing.
 */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",")
const hasKannada = (text: string) => /[\u0C80-\u0CFF]/.test(text)

describe("the dictionaries", () => {
  it("Kannada has every key English has, and no extra", () => {
    expect(Object.keys(kn).sort()).toEqual(Object.keys(en).sort())
  })

  it("every Kannada text is real Kannada (not a copy of the English) with the same {values}", () => {
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect(kn[key].trim().length, key).toBeGreaterThan(0)
      expect(placeholders(kn[key]), `${key}: values`).toBe(placeholders(en[key]))
      // A few texts are meant to read the same in both (a brand name, a number); everything else must contain Kannada letters.
      expect(hasKannada(kn[key]), `${key} has no Kannada letters: ${kn[key]}`).toBe(true)
    }
  })

  it("translate fills values, and falls back to English for a missing key", () => {
    expect(translate("en", "res.otherOptions", { n: 3 })).toBe("Other options (3)")
    expect(translate("kn", "res.otherOptions", { n: 3 })).toBe("ಇತರ ಆಯ್ಕೆಗಳು (3)")
    expect(translate("kn", "res.arriveBy", {})).toContain("{time}") // an unfilled value stays visible, never "undefined"
  })
})

function Probe() {
  const { t } = useT()
  return <p>{t("res.start")}</p>
}

describe("the switch", () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.lang = "en"
  })

  it("changes the words on the screen, sets <html lang> and is remembered", async () => {
    const user = userEvent.setup()
    const { unmount } = render(
      <MemoryRouter>
        <I18nProvider>
          <LanguageSwitch />
          <Probe />
          <TravellersPicker companions={[]} onChange={() => {}} />
        </I18nProvider>
      </MemoryRouter>,
    )
    expect(screen.getByText("Start Journey")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "Kannada" }))
    expect(screen.getByText("ಪ್ರಯಾಣ ಪ್ರಾರಂಭಿಸಿ")).toBeInTheDocument()
    expect(screen.getByText("ಬೇರೆಯವರೊಂದಿಗೆ ಪ್ರಯಾಣಿಸುತ್ತಿದ್ದೀರಾ?")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Kannada" })).toHaveAttribute("aria-pressed", "true")
    expect(document.documentElement.lang).toBe("kn")
    expect(window.localStorage.getItem("ts_lang")).toBe("kn")
    unmount()
    // A new visit starts in the language the rider chose.
    render(<I18nProvider><Probe /></I18nProvider>)
    expect(screen.getByText("ಪ್ರಯಾಣ ಪ್ರಾರಂಭಿಸಿ")).toBeInTheDocument()
  })

  it("translates a component that sits on a result screen (the Monsoon banner), and what is said while the server sleeps", async () => {
    window.localStorage.setItem("ts_lang", "kn")
    render(
      <I18nProvider>
        <MonsoonBanner monsoon={{ active: true, raining: true, summary: "s", avoided: [], markers: [] }} onSignIn={() => {}} />
      </I18nProvider>,
    )
    expect(screen.getByText(/ಬಿಬಿಎಂಪಿಯ ಪ್ರವಾಹ-ಪೀಡಿತ ಸ್ಥಳಗಳ ಪಟ್ಟಿ/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /ಸೈನ್ ಇನ್ ಮಾಡಿ/ })).toBeInTheDocument()

    // The hosted server sleeps when nobody uses it. The request waits long enough to wake it, and when even that is not
    // enough the rider reads a sentence in their language, never axios's own "timeout of 10000ms exceeded".
    const { adapter } = api.defaults
    const fail = (message: string, code: string, response?: object) => (config: InternalAxiosRequestConfig) =>
      Promise.reject(new AxiosError(message.replace("{ms}", String(config.timeout)), code, config, null, response as never))
    const messageOf = () => api.get("/anything").then(() => "no error", (err: ApiError) => `${err.status ?? "no answer"}: ${err.message}`)
    try {
      let waited = 0
      api.defaults.adapter = (config) => { waited = config.timeout ?? 0; return fail("timeout of {ms}ms exceeded", "ECONNABORTED")(config) }
      render(<I18nProvider><NearbyTransit origin={{ name: "A", address: "A", latitude: 12.97, longitude: 77.59 }} /></I18nProvider>)
      expect(screen.getByText(kn["nearby.title"])).toBeInTheDocument()
      expect(await screen.findByText(kn["err.slow"])).toBeInTheDocument()
      expect(screen.queryByText(/timeout of/)).toBeNull()
      expect(waited).toBeGreaterThanOrEqual(45_000)
      window.localStorage.setItem("ts_lang", "en")
      expect(await messageOf()).toBe(`no answer: ${en["err.slow"]}`)
      api.defaults.adapter = fail("Network Error", "ERR_NETWORK")
      expect(await messageOf()).toBe(`no answer: ${en["err.offline"]}`)
      // What the server itself says is shown as it is.
      api.defaults.adapter = fail("Request failed with status code 404", "ERR_BAD_REQUEST", { status: 404, data: { message: "No route was found." } })
      expect(await messageOf()).toBe("404: No route was found.")
    } finally {
      api.defaults.adapter = adapter
    }
  })
})

describe("route steps in Kannada", () => {
  beforeEach(() => { window.localStorage.clear(); document.documentElement.lang = "en" })
  const line = { type: "LineString" as const, coordinates: [[77.5, 12.9], [77.6, 12.95]] as [number, number][] }
  const route = {
    id: "r", label: "BALANCED", labelDisplay: "Balanced", labelColor: "#000",
    segments: [
      { id: "w", mode: "walking", from: { name: "Home", latitude: 1, longitude: 1 }, to: { name: "Madivala (Silk Board)", nameKn: "ಮಡಿವಾಳ", latitude: 1, longitude: 1 }, distanceMeters: 440, durationSeconds: 340, estimatedFare: 0, instruction: "Walk 440 m to Madivala (Silk Board)", geometry: line },
      { id: "b", mode: "bus", from: { name: "Madivala (Silk Board)", nameKn: "ಮಡಿವಾಳ", latitude: 1, longitude: 1 }, to: { name: "Kempegowda Bus Station", nameKn: "ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ", latitude: 1, longitude: 1 }, distanceMeters: 11000, durationSeconds: 2280, estimatedFare: 27, instruction: "Take bus", geometry: line,
        transitDetails: { lineName: "BMTC 360-K", lineColor: "#0f766e", routeNumber: "360-K", towards: "Kempegowda Bus Station", stopCount: 8, stops: ["a", "b"], waitMinutes: 8 } },
    ],
    totalDistanceMeters: 11440, totalDurationSeconds: 2620, totalFare: 27, totalWalkingMeters: 440, transferCount: 0, modes: ["walking", "bus"], summary: "", isDemoData: true,
  } as unknown as MultimodalRoute

  it("composes each step from the leg's facts, with the official Kannada place names", async () => {
    window.localStorage.setItem("ts_lang", "kn")
    const user = userEvent.setup()
    render(<I18nProvider><SegmentTimeline route={route} /></I18nProvider>)
    await user.click(screen.getByRole("button", { name: /ಹಂತ ಹಂತದ ಪ್ರಯಾಣ/ }))
    expect(screen.getByText("ಮಡಿವಾಳ ವರೆಗೆ 440 m ನಡೆಯಿರಿ")).toBeInTheDocument()
    expect(screen.getByText("ಮಡಿವಾಳ → ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ")).toBeInTheDocument()
    expect(screen.getByText(/8 ನಿಲ್ದಾಣಗಳು ನಂತರ ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ ನಲ್ಲಿ ಇಳಿಯಿರಿ/)).toBeInTheDocument()
  })

  it("keeps the server's English sentence and place names in English", async () => {
    const user = userEvent.setup()
    render(<I18nProvider><SegmentTimeline route={route} /></I18nProvider>)
    await user.click(screen.getByRole("button", { name: /Step-by-step journey/ }))
    expect(screen.getByText("Walk 440 m to Madivala (Silk Board)")).toBeInTheDocument()
    expect(screen.getByText("Madivala (Silk Board) → Kempegowda Bus Station")).toBeInTheDocument()
  })
})
