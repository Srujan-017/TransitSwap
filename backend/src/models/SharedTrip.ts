import mongoose, { type Document, type Model, Schema } from "mongoose"
import { RIDE_MODES, type RideMode } from "./RideLog"

export interface SharedStep {
  mode: RideMode
  from: string
  to: string
  minutes: number
  /** [longitude, latitude] points, thinned out by the phone: only to draw the line. */
  path?: Array<[number, number]>
}

/**
 * One journey a rider chose to share with family. It never says whose journey it is, keeps only the newest position, and is
 * deleted when the rider stops sharing or when it ends. The link and the rider's key are stored only as SHA-256 hashes.
 */
export interface ISharedTrip extends Document {
  tokenHash: string
  ownerKeyHash: string
  to: string
  destination: { latitude: number; longitude: number }
  steps: SharedStep[]
  legIndex: number
  arriveAt: Date
  done: boolean
  /** A demonstration, not a real journey: the follow page says "Practice journey". */
  simulated: boolean
  position?: { latitude: number; longitude: number; at: Date }
  expiresAt: Date
  createdAt: Date
}

const sharedTripSchema = new Schema<ISharedTrip>(
  {
    tokenHash: { type: String, required: true, unique: true },
    ownerKeyHash: { type: String, required: true },
    to: { type: String, required: true, trim: true, maxlength: 160 },
    destination: { latitude: { type: Number, required: true }, longitude: { type: Number, required: true } },
    steps: [
      {
        _id: false,
        mode: { type: String, enum: RIDE_MODES, required: true },
        from: { type: String, trim: true, maxlength: 160 },
        to: { type: String, trim: true, maxlength: 160 },
        minutes: { type: Number, required: true, min: 0 },
        path: { type: [[Number]], default: undefined },
      },
    ],
    legIndex: { type: Number, default: 0 },
    arriveAt: { type: Date, required: true },
    done: { type: Boolean, default: false },
    simulated: { type: Boolean, default: false },
    position: { type: new Schema({ latitude: Number, longitude: Number, at: Date }, { _id: false }), default: undefined },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
)
// The database removes ended journeys by itself (within about a minute); reads also check the time.
sharedTripSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const SharedTrip: Model<ISharedTrip> = mongoose.model<ISharedTrip>("SharedTrip", sharedTripSchema)
