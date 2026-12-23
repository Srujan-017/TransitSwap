import mongoose, { type Document, type Model, Schema } from "mongoose"

/**
 * A rider saying "this road / stop is flooded" — or, later, "the water has gone" (Monsoon mode, 5-day plan phase 5).
 * Reports are about a PLACE (where the rider is), not a station: Bengaluru floods at underpasses, junctions and low
 * roads. They live for three hours; see floodReportService for how they become warnings and then route changes.
 */
export interface IFloodReport extends Document {
  userId: mongoose.Types.ObjectId
  latitude: number
  longitude: number
  placeName: string
  status: "flooded" | "cleared"
  reportedAt: Date
  createdAt: Date
  updatedAt: Date
}

const floodReportSchema = new Schema<IFloodReport>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    placeName: { type: String, required: true, trim: true, maxlength: 120 },
    status: { type: String, enum: ["flooded", "cleared"], default: "flooded" },
    reportedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true },
)

floodReportSchema.index({ reportedAt: -1 })

export const FloodReport: Model<IFloodReport> = mongoose.model<IFloodReport>("FloodReport", floodReportSchema)
