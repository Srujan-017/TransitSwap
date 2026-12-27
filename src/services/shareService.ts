import type { MultimodalMode } from "../types/multimodal"
import api from "./api"

export interface SharedStep { mode: MultimodalMode; from: string; to: string; minutes: number; path?: Array<[number, number]> }
export interface NewShare { to: string; destination: { latitude: number; longitude: number }; steps: SharedStep[]; arriveAt: string; simulated: boolean }
export interface ShareKeys { token: string; ownerKey: string }
export interface ShareUpdate { latitude: number; longitude: number; legIndex: number; arriveAt: string; done: boolean; simulated: boolean; steps?: SharedStep[] }
export interface FollowedTrip extends NewShare { legIndex: number; done: boolean; expiresAt: string; position: { latitude: number; longitude: number; at: string } | null }

const PATIENT = { timeout: 45_000 }
const key = (ownerKey: string) => ({ headers: { "x-owner-key": ownerKey } })

export const shareService = {
  async start(trip: NewShare): Promise<ShareKeys> {
    const { data } = await api.post<{ data: ShareKeys }>("/share", trip, PATIENT)
    return { token: data.data.token, ownerKey: data.data.ownerKey }
  },
  async move({ token, ownerKey }: ShareKeys, update: ShareUpdate): Promise<void> {
    await api.put(`/share/${token}/position`, update, key(ownerKey))
  },
  async stop({ token, ownerKey }: ShareKeys): Promise<void> {
    await api.post(`/share/${token}/stop`, {}, { ...PATIENT, ...key(ownerKey) })
  },
  async follow(token: string): Promise<FollowedTrip> {
    const { data } = await api.get<{ data: FollowedTrip }>(`/share/${encodeURIComponent(token)}`, PATIENT)
    return data.data
  },
}
