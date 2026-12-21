import {
  clearTrafficStatsCmd,
  getTrafficStatsSnapshot,
  saveTrafficNodeCycleRuleCmd,
} from '@/services/cmds'

import { INITIAL_NODE_CYCLE_RULES, generateMockSamples } from './mock-data'
import type { NodeCycleRule, TrafficSample } from './types'

export interface TrafficStatsSnapshotDto {
  samples: TrafficSample[]
  cycleRules: NodeCycleRule[]
}

const isTauriEnv = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

let mockSamplesCache: TrafficSample[] | null = null
let mockCycleRulesCache: Record<string, NodeCycleRule> | null = null

function ensureMockState() {
  if (!mockSamplesCache) {
    mockSamplesCache = generateMockSamples()
  }
  if (!mockCycleRulesCache) {
    mockCycleRulesCache = { ...INITIAL_NODE_CYCLE_RULES }
  }
  return {
    samples: mockSamplesCache,
    cycleRules: mockCycleRulesCache,
  }
}

export async function fetchTrafficStatsSnapshot(): Promise<TrafficStatsSnapshotDto> {
  if (isTauriEnv()) {
    return getTrafficStatsSnapshot()
  }

  const state = ensureMockState()
  return {
    samples: state.samples,
    cycleRules: Object.values(state.cycleRules),
  }
}

export async function saveTrafficNodeCycleRule(
  nodeName: string,
  resetDay: number | null,
): Promise<void> {
  if (isTauriEnv()) {
    await saveTrafficNodeCycleRuleCmd(nodeName, resetDay)
    return
  }

  const state = ensureMockState()
  state.cycleRules[nodeName] = { nodeName, resetDay }
}

export async function clearTrafficStatsRecords(
  clearCycleRules = false,
): Promise<void> {
  if (isTauriEnv()) {
    await clearTrafficStatsCmd(clearCycleRules)
    return
  }

  const state = ensureMockState()
  mockSamplesCache = []
  if (clearCycleRules) {
    mockCycleRulesCache = {}
  } else {
    mockCycleRulesCache = state.cycleRules
  }
}
