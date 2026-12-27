import { createHash, randomBytes, timingSafeEqual } from "crypto"
import mongoose from "mongoose"
import { AppError } from "../middleware/errorHandler"
import { SharedTrip, type ISharedTrip, type SharedStep } from "../models/SharedTrip"

const AFTER_ARRIVAL_MS = 60 * 60_000
const LONGEST_MS = 6 * 60 * 60_000

/** 60 minutes after the expected arrival (or after now, when that is already past), and never over 6 hours after it was made. */
export function expiryOf(createdAt: Date, arriveAt: Date, now: Date): Date {
  return new Date(Math.min(Math.max(arriveAt.getTime(), now.getTime()) + AFTER_ARRIVAL_MS, createdAt.getTime() + LONGEST_MS))
}

export interface NewShare { to: string; destination: { latitude: number; longitude: number }; steps: SharedStep[]; arriveAt: string; simulated: boolean }
export interface ShareUpdate { latitude: number; longitude: number; legIndex: number; arriveAt: string; done: boolean; simulated: boolean; steps?: SharedStep[] }

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex")
const secret = () => randomBytes(32).toString("base64url")
/** The same answer for a stopped, expired, wrong or cut-off link, so a stranger learns nothing from it. */
const ended = () => new AppError("This link has ended.", 404)
const cleanSteps = (steps: SharedStep[]): SharedStep[] =>
  steps.map(({ mode, from, to, minutes, path }) => ({ mode, from, to, minutes, ...(path ? { path } : {}) }))

function ensureDb(): void {
  if (mongoose.connection.readyState !== 1) throw new AppError("Sharing is not available right now.", 503)
}

async function find(token: string): Promise<ISharedTrip> {
  ensureDb()
  if (!/^[\w-]{43}$/.test(token)) throw ended()
  const trip = await SharedTrip.findOne({ tokenHash: hash(token), expiresAt: { $gt: new Date() } })
  if (!trip) throw ended()
  return trip
}

async function findOwned(token: string, key: string | undefined): Promise<ISharedTrip> {
  const trip = await find(token)
  if (!key || !timingSafeEqual(Buffer.from(hash(key)), Buffer.from(trip.ownerKeyHash))) throw new AppError("Only the phone that shared this journey can change it.", 403)
  return trip
}

export const shareService = {
  async create(input: NewShare) {
    ensureDb()
    const token = secret(), ownerKey = secret()
    const now = new Date()
    const arriveAt = new Date(input.arriveAt)
    const expiresAt = expiryOf(now, arriveAt, now)
    await SharedTrip.create({
      tokenHash: hash(token), ownerKeyHash: hash(ownerKey), to: input.to,
      destination: { latitude: input.destination.latitude, longitude: input.destination.longitude },
      steps: cleanSteps(input.steps), arriveAt, simulated: input.simulated, expiresAt,
    })
    return { token, ownerKey, expiresAt }
  },

  /** Replaces the last known place: no trail is kept. */
  async move(token: string, key: string | undefined, u: ShareUpdate) {
    const trip = await findOwned(token, key)
    const now = new Date()
    const arriveAt = new Date(u.arriveAt)
    const expiresAt = expiryOf(trip.createdAt, arriveAt, now)
    await SharedTrip.updateOne({ _id: trip._id }, {
      $set: {
        position: { latitude: u.latitude, longitude: u.longitude, at: now }, legIndex: u.legIndex, arriveAt, done: u.done, simulated: u.simulated, expiresAt,
        ...(u.steps ? { steps: cleanSteps(u.steps) } : {}),
      },
    })
    return { expiresAt }
  },

  async stop(token: string, key: string | undefined) {
    const trip = await findOwned(token, key)
    await SharedTrip.deleteOne({ _id: trip._id })
  },

  /** What the family sees. */
  async see(token: string) {
    const { to, destination, steps, legIndex, arriveAt, done, simulated, position, expiresAt } = await find(token)
    return { to, destination, steps, legIndex, arriveAt, done, simulated, position: position ?? null, expiresAt }
  },
}
