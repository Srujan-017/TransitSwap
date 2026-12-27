import Button from "../ui/Button"

interface Props { noun: string; waiting: number; sending: boolean; error: string; done: string; kept: boolean; onSend: () => void }

/** What was sent, what is still on this phone, and a button to try again. */
export default function OutboxNotice({ noun, waiting, sending, error, done, kept, onSend }: Props) {
  return (
    <>
      {!kept && (
        <p role="alert" className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This phone is not keeping what you enter (its storage is full or switched off). Do not close this page until your {noun} is saved.
        </p>
      )}
      <div aria-live="polite" className="space-y-3 empty:hidden">
        {done && <p className="rounded-control border border-go-200 bg-go-50 px-3 py-2 text-sm text-go-900">{done}</p>}
        {waiting > 0 && !sending && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span>{waiting} {waiting === 1 ? `${noun} is` : `${noun}s are`} waiting on this phone.</span>
            <Button variant="outline" onClick={onSend}>Send now</Button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </>
  )
}
