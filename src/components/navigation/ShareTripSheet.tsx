import { useId, useRef, useState } from "react"
import { Check, Copy, Send } from "lucide-react"
import type { ShareStatus } from "../../hooks/useShareTrip"
import { useT } from "../../i18n/I18nProvider"
import Button from "../ui/Button"
import Sheet from "../ui/Sheet"

interface Props { open: boolean; onClose: () => void; status: ShareStatus; link: string | null; place: string; onStart: () => void; onStop: () => void }

/** Family link: says exactly what is shared, then makes the link, and lets the rider copy it, send it or stop. */
export default function ShareTripSheet({ open, onClose, status, link, place, onStart, onStop }: Props) {
  const { t } = useT()
  const [copied, setCopied] = useState(false)
  const boxId = useId()
  const box = useRef<HTMLInputElement>(null)

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 3000)
    } catch {
      box.current?.select() // the rider can copy it by hand
    }
  }
  const send = () => { if (link) void navigator.share({ text: t("share.message", { place }), url: link }).catch(() => {}) }

  return (
    <Sheet open={open} onClose={onClose} title={t("share.title")}>
      <div className="space-y-3 text-sm text-navy-800">
        <p>{t("share.what")}</p>
        <p>{t("share.ends")}</p>
        <p role="status" className="font-medium text-amber-900 empty:hidden">{status === "error" ? t("share.error") : status === "ended" ? t("share.ended") : ""}</p>
        {status === "on" && link ? (
          <>
            <label htmlFor={boxId} className="block font-semibold text-navy-900">{t("share.link")}</label>
            <input ref={box} id={boxId} readOnly value={link} onFocus={(e) => e.target.select()} className="min-h-11 w-full rounded-control border border-navy-200 bg-navy-50 px-3 text-sm text-navy-900" />
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" onClick={() => void copy()} icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}>{copied ? t("share.copied") : t("share.copy")}</Button>
              {typeof navigator.share === "function" && <Button variant="outline" className="min-h-11" onClick={send} icon={<Send className="h-4 w-4" />}>{t("share.send")}</Button>}
              <Button variant="outline" className="min-h-11" onClick={onStop}>{t("share.stop")}</Button>
            </div>
          </>
        ) : (
          <Button className="min-h-11" fullWidth disabled={status === "starting"} onClick={onStart}>{status === "starting" ? t("share.starting") : t("share.start")}</Button>
        )}
      </div>
    </Sheet>
  )
}
