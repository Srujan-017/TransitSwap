import mongoose, { type Document, type Model, Schema } from "mongoose"

/** A test ride one of the team really took: what the planner said, and what the rider's phone and purse said. */
export const RIDE_MODES = ["walking", "bus", "metro", "auto"] as const
export type RideMode = (typeof RIDE_MODES)[number]

export interface IRideLog extends Document {
  userId: mongoose.Types.ObjectId
  /** Made on the phone, so a ride sent twice over a bad connection is kept once. */
  clientId: string
  from: string
  to: string
  leftAt: Date
  plannedMinutes: number
  actualMinutes: number
  plannedFare: number
  actualFare: number
  /** A ride's leg counts the walk to it and the wait for it: the phone only knows when the rider boarded and got off. */
  legs: Array<{ mode: RideMode; plannedMinutes: number; actualMinutes: number; name?: string }>
  createdAt: Date
  updatedAt: Date
}

const rideLogSchema = new Schema<IRideLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    clientId: { type: String, required: true, maxlength: 60 },
    from: { type: String, required: true, trim: true, maxlength: 160 },
    to: { type: String, required: true, trim: true, maxlength: 160 },
    leftAt: { type: Date, required: true },
    plannedMinutes: { type: Number, required: true, min: 1 },
    actualMinutes: { type: Number, required: true, min: 1 },
    plannedFare: { type: Number, required: true, min: 0 },
    actualFare: { type: Number, required: true, min: 0 },
    legs: [
      {
        _id: false,
        mode: { type: String, enum: RIDE_MODES, required: true },
        plannedMinutes: { type: Number, required: true, min: 0 },
        actualMinutes: { type: Number, required: true, min: 0 },
        name: { type: String, trim: true, maxlength: 80 },
      },
    ],
  },
  { timestamps: true },
)
rideLogSchema.index({ userId: 1, clientId: 1 }, { unique: true })

export const RideLog: Model<IRideLog> = mongoose.model<IRideLog>("RideLog", rideLogSchema)
