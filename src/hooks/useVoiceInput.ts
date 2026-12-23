import { useCallback, useEffect, useRef, useState } from "react"

/** The parts of the browser's speech-recognition object this app uses (TypeScript's DOM types do not include it). */
interface RecognitionResultList { length: number; [index: number]: { length: number; isFinal?: boolean; [alt: number]: { transcript: string } } }
interface Recognition {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  continuous: boolean
  onresult: ((event: { results: RecognitionResultList }) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type RecognitionConstructor = new () => Recognition

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Voice input is offered only where the browser has speech recognition (Chrome, Edge, Safari; not Firefox). */
export function voiceInputSupported(): boolean {
  return recognitionConstructor() !== null
}

export type VoiceState = "idle" | "listening" | "unheard" | "error"

/**
 * Speak a place: listens once and hands the words to `onText`. `language` picks the recogniser: "en-IN" or "kn-IN" (Kannada).
 * The audio goes to the browser's own speech service, not to TransitSwap; nothing is stored. Resolves to "unheard" when
 * nothing was recognised and "error" when the service is blocked or unavailable (the rider can always type instead).
 */
export function useVoiceInput(language: "en-IN" | "kn-IN", onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle")
  const recognitionRef = useRef<Recognition | null>(null)
  const heardRef = useRef(false)
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const stop = useCallback(() => {
    recognitionRef.current?.stop()
  }, [])

  const start = useCallback(() => {
    const Ctor = recognitionConstructor()
    if (!Ctor) { setState("error"); return }
    recognitionRef.current?.abort()
    const recognition = new Ctor()
    recognition.lang = language
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognition.continuous = false
    heardRef.current = false
    recognition.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript?.trim()
      if (text) {
        heardRef.current = true
        onTextRef.current(text)
      }
    }
    recognition.onerror = (event) => {
      // "no-speech" is only silence; anything else (not-allowed, network, service-not-allowed) is a real failure.
      setState(event.error === "no-speech" || event.error === "aborted" ? "unheard" : "error")
    }
    recognition.onend = () => {
      setState((current) => (current === "listening" ? (heardRef.current ? "idle" : "unheard") : current))
      recognitionRef.current = null
    }
    recognitionRef.current = recognition
    setState("listening")
    try {
      recognition.start()
    } catch {
      setState("error")
    }
  }, [language])

  useEffect(() => () => recognitionRef.current?.abort(), [])

  return { state, start, stop, supported: voiceInputSupported() }
}
