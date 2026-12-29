import { MessageCircle } from "lucide-react"
import type { TalkCount } from "../../voice/talkStudy"
import Badge from "../ui/Badge"
import Card from "../ui/Card"
import StatTile from "../ui/StatTile"

/** Fewer sentences than this say too little to show a number. */
const MIN_SENTENCES = 30

/** How many sentences said by testers "Say or type your trip" understood. Shown only once there are enough of them. */
export default function TalkStudyCard({ data }: { data: TalkCount | null }) {
  if (!data || data.sentences < MIN_SENTENCES) return null
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display font-semibold text-navy-900">
          <MessageCircle className="h-5 w-5 text-go-700" aria-hidden="true" /> Say or type your trip: what it understands
        </h2>
        <Badge variant="success">Said by testers</Badge>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile className="shadow-none" label="Sentences" value={String(data.sentences)} />
        <StatTile className="shadow-none" label="Both places right" value={`${data.placesRight} of ${data.sentences}`} />
        <StatTile className="shadow-none" label="Everything right" value={`${data.everythingRight} of ${data.sentences}`} />
      </div>
      <p className="mt-3 text-xs text-navy-600">Counted by a test each time the project is checked. Sentences the team wrote while building the reader are not included.</p>
    </Card>
  )
}
