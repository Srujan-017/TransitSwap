import type { Response, NextFunction } from "express"
import type { Request } from "express"
import type { AuthenticatedRequest } from "../types"
import { accessibilityService } from "../services/accessibilityService"
import { sendSuccess } from "../utils/response"
import { AppError } from "../middleware/errorHandler"

export async function listAccessibilityStations(_req: Request, res: Response, next: NextFunction) {
  try {
    const stations = await accessibilityService.listStations()
    sendSuccess(res, stations, `${stations.length} accessibility station records returned (synthetic demo dataset).`)
  } catch (err) {
    next(err)
  }
}

export async function getAccessibilityStation(req: Request, res: Response, next: NextFunction) {
  try {
    const station = await accessibilityService.getStation(req.params.stationId)
    if (!station) throw new AppError("Accessibility station not found.", 404)
    sendSuccess(res, station)
  } catch (err) {
    next(err)
  }
}

export async function reportAccessibilityIssue(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const { report, liveState, nextStep } = await accessibilityService.reportIssue(req.user!.userId, req.body)
    // `data` stays the stored report (existing clients read it); what happens next is a new optional field.
    res.status(201).json({ success: true, data: report, message: "Accessibility report submitted for verification.", liveState, nextStep })
  } catch (err) {
    next(err)
  }
}

export async function getLiveAccessibilityStatus(_req: Request, res: Response, next: NextFunction) {
  try {
    const stations = await accessibilityService.liveStatusList()
    sendSuccess(res, stations, `${stations.length} station(s) with reported problems right now.`)
  } catch (err) {
    next(err)
  }
}

export async function getStationReports(req: Request, res: Response, next: NextFunction) {
  try {
    const reports = await accessibilityService.getReportsForStation(req.params.stationId)
    sendSuccess(res, reports, `${reports.length} community reports found.`)
  } catch (err) {
    next(err)
  }
}
