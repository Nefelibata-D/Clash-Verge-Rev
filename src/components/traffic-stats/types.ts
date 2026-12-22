export type TrafficRange = 'today' | '7d' | '30d' | 'cycle'

export type BreakdownTab = 'nodes' | 'processes'

export interface NodeCycleRule {
  nodeName: string
  /** Monthly reset day (1-28), null means not configured */
  resetDay: number | null
}

export interface TrafficSample {
  /** Unix timestamp in milliseconds (aligned to hour) */
  hourTs: number
  nodeName: string
  processName: string
  processPath: string
  upload: number
  download: number
}

export interface TrendPoint {
  key: string
  label: string
  fullLabel: string
  upload: number
  download: number
  total: number
}

export interface SubShareItem {
  name: string
  upload: number
  download: number
  total: number
  ratio: number
}

export interface ChainedNodeInfo {
  nodeName: string
  viaGroup: string
}

export interface NodeStatRow {
  nodeName: string
  isDirect: boolean
  chainedViaGroup: string | null
  upload: number
  download: number
  total: number
  ratio: number
  cycleRule: NodeCycleRule
  cycleStartTs: number | null
  nextResetTs: number | null
  daysRemaining: number | null
  /** Total traffic of this node within its own reset cycle (null if resetDay unset) */
  cycleTotal: number | null
  processes: SubShareItem[]
}

export interface ProcessStatRow {
  processName: string
  processPath: string
  topNode: string
  upload: number
  download: number
  total: number
  ratio: number
  nodes: SubShareItem[]
}

export interface AggregatedTrafficView {
  totalUpload: number
  totalDownload: number
  totalBytes: number
  activeNodeCount: number
  activeProcessCount: number
  trend: TrendPoint[]
  nodes: NodeStatRow[]
  processes: ProcessStatRow[]
}
