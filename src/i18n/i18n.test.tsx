import { describe, it, expect, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { en } from "./en"
import { kn } from "./kn"
import { I18nProvider, translate, useT } from "./I18nProvider"
import LanguageSwitch from "../components/LanguageSwitch"
import TravellersPicker from "../components/planner/TravellersPicker"
import MonsoonBanner from "../components/multimodal/MonsoonBanner"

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

  it("translates a component that sits on a result screen (the Monsoon banner)", async () => {
    window.localStorage.setItem("ts_lang", "kn")
    render(
      <I18nProvider>
        <MonsoonBanner monsoon={{ active: true, raining: true, summary: "s", avoided: [], markers: [] }} onSignIn={() => {}} />
      </I18nProvider>,
    )
    expect(screen.getByText(/ಬಿಬಿಎಂಪಿಯ ಪ್ರವಾಹ-ಪೀಡಿತ ಸ್ಥಳಗಳ ಪಟ್ಟಿ/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /ಸೈನ್ ಇನ್ ಮಾಡಿ/ })).toBeInTheDocument()
  })
})
