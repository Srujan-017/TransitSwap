import { describe, it, expect, vi, afterEach } from "vitest"
import { render, renderHook, screen, act, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import LocationSearch from "../components/routing/LocationSearch"
import { I18nProvider } from "../i18n/I18nProvider"
import { useVoiceInput } from "./useVoiceInput"

vi.mock("../services/mapService", () => ({ mapService: { search: vi.fn().mockResolvedValue([]), reverse: vi.fn() } }))
import { mapService } from "../services/mapService"

/**
 * Voice search (5-day plan, phase 6): a microphone beside the place search where the browser has speech recognition; what
 * is heard becomes the search text. The recogniser follows the app's language (en-IN or kn-IN).
 */
class FakeRecognition {
  static last: FakeRecognition | null = null
  lang = ""
  interimResults = false
  maxAlternatives = 1
  continuous = false
  onresult: ((e: { results: unknown }) => void) | null = null
  onerror: ((e: { error?: string }) => void) | null = null
  onend: (() => void) | null = null
  started = false
  constructor() { FakeRecognition.last = this }
  start() { this.started = true }
  stop() { this.onend?.() }
  abort() {}
  hear(...guesses: string[]) { this.onresult?.({ results: [guesses.map((transcript) => ({ transcript }))] }); this.onend?.() }
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition
  delete (window as unknown as Record<string, unknown>).SpeechRecognition
  FakeRecognition.last = null
  window.localStorage.clear()
  vi.clearAllMocks()
})

const renderSearch = () =>
  render(
    <MemoryRouter>
      <I18nProvider>
        <LocationSearch label="Destination" placeholder="Search destination…" value={null} onSelect={() => {}} onClear={() => {}} />
      </I18nProvider>
    </MemoryRouter>,
  )

describe("voice search", () => {
  it("asks the browser for up to five guesses and hands them on, the best first", () => {
    ;(window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition
    const heard = vi.fn()
    const { result } = renderHook(() => useVoiceInput("en-IN", heard))
    act(() => result.current.start())
    expect(FakeRecognition.last!.maxAlternatives).toBe(5)
    act(() => FakeRecognition.last!.hear("take me to magic stick", " take me to majestic ", ""))
    expect(heard).toHaveBeenCalledWith("take me to magic stick", ["take me to majestic"])
    expect(result.current.state).toBe("idle")
  })

  it("is not offered where the browser cannot recognise speech", () => {
    renderSearch()
    expect(screen.queryByRole("button", { name: /Speak a place/ })).toBeNull()
  })

  it("listens in English, and what is heard becomes the search text", async () => {
    ;(window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition
    const user = userEvent.setup()
    renderSearch()
    await user.click(screen.getByRole("button", { name: /Speak a place \(Destination\)/ }))
    expect(FakeRecognition.last!.started).toBe(true)
    expect(FakeRecognition.last!.lang).toBe("en-IN")
    expect(screen.getByRole("button", { name: "Stop listening" })).toHaveAttribute("aria-pressed", "true")
    act(() => FakeRecognition.last!.hear("Majestic bus station"))
    expect(screen.getByRole("combobox")).toHaveValue("Majestic bus station")
    await waitFor(() => expect(mapService.search).toHaveBeenCalledWith("Majestic bus station"))
  })

  it("listens in Kannada when the app is in Kannada, and says so in Kannada when nothing was heard", async () => {
    ;(window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition
    window.localStorage.setItem("ts_lang", "kn")
    const user = userEvent.setup()
    renderSearch()
    await user.click(screen.getByRole("button", { name: /ಸ್ಥಳವನ್ನು ಹೇಳಿ/ }))
    expect(FakeRecognition.last!.lang).toBe("kn-IN")
    act(() => FakeRecognition.last!.stop())
    expect(await screen.findByText("ಸ್ಥಳ ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ, ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.")).toBeInTheDocument()
  })

  it("says so when the speech service is blocked, and typing still works", async () => {
    ;(window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition
    const user = userEvent.setup()
    renderSearch()
    await user.click(screen.getByRole("button", { name: /Speak a place/ }))
    act(() => FakeRecognition.last!.onerror?.({ error: "not-allowed" }))
    expect(await screen.findByText(/Voice search is not available right now/)).toBeInTheDocument()
    await user.type(screen.getByRole("combobox"), "Hebbal")
    expect(screen.getByRole("combobox")).toHaveValue("Hebbal")
  })
})
