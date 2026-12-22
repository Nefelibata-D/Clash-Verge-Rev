import dayjs from 'dayjs'

import type {
  AggregatedTrafficView,
  NodeCycleRule,
  NodeStatRow,
  ProcessStatRow,
  SubShareItem,
  TrafficRange,
  TrafficSample,
  TrendPoint,
} from './types'

const MB = 1024 ** 2

export const INITIAL_NODE_CYCLE_RULES: Record<string, NodeCycleRule> = {
  '香港 01 IPLC': {
    nodeName: '香港 01 IPLC',
    resetDay: 15,
  },
  '日本 东京 02': {
    nodeName: '日本 东京 02',
    resetDay: 1,
  },
  '新加坡 03': {
    nodeName: '新加坡 03',
    resetDay: 20,
  },
  '美国 洛杉矶 01': {
    nodeName: '美国 洛杉矶 01',
    resetDay: 8,
  },
  '台湾 台北 01': {
    nodeName: '台湾 台北 01',
    resetDay: null,
  },
  DIRECT: {
    nodeName: 'DIRECT',
    resetDay: null,
  },
}

export const INITIAL_CHAINED_NODES: Record<string, string> = {
  cliproxy: '主力均衡组',
}

const MOCK_NODES = [
  { name: '香港 01 IPLC', weight: 1.45 },
  { name: '日本 东京 02', weight: 1.05 },
  { name: '新加坡 03', weight: 0.72 },
  { name: '美国 洛杉矶 01', weight: 0.64 },
  { name: '台湾 台北 01', weight: 0.36 },
  { name: 'cliproxy', weight: 0.85 },
  { name: 'DIRECT', weight: 1.25 },
]

const MOCK_PROCESSES = [
  {
    name: 'chrome.exe',
    path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    weight: 1.6,
    upRatio: 0.14,
  },
  {
    name: 'Cursor.exe',
    path: 'C:\\Users\\dzc\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
    weight: 0.92,
    upRatio: 0.28,
  },
  {
    name: 'Telegram.exe',
    path: 'C:\\Users\\dzc\\AppData\\Roaming\\Telegram Desktop\\Telegram.exe',
    weight: 0.78,
    upRatio: 0.22,
  },
  {
    name: 'qbittorrent.exe',
    path: 'C:\\Program Files\\qBittorrent\\qbittorrent.exe',
    weight: 1.15,
    upRatio: 0.46,
  },
  {
    name: 'Code.exe',
    path: 'C:\\Users\\dzc\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
    weight: 0.48,
    upRatio: 0.25,
  },
  {
    name: 'Discord.exe',
    path: 'C:\\Users\\dzc\\AppData\\Local\\Discord\\app-1.0.9168\\Discord.exe',
    weight: 0.42,
    upRatio: 0.31,
  },
  {
    name: 'git.exe',
    path: 'C:\\Program Files\\Git\\mingw64\\bin\\git.exe',
    weight: 0.28,
    upRatio: 0.42,
  },
  {
    name: 'python.exe',
    path: 'D:\\Python\\python.exe',
    weight: 0.35,
    upRatio: 0.19,
  },
  {
    name: 'msedge.exe',
    path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    weight: 0.18,
    upRatio: 0.16,
  },
  {
    name: 'node.exe',
    path: 'C:\\Program Files\\nodejs\\node.exe',
    weight: 0.14,
    upRatio: 0.24,
  },
  {
    name: 'Spotify.exe',
    path: 'C:\\Users\\dzc\\AppData\\Roaming\\Spotify\\Spotify.exe',
    weight: 0.11,
    upRatio: 0.08,
  },
  {
    name: 'curl.exe',
    path: 'C:\\Windows\\System32\\curl.exe',
    weight: 0.05,
    upRatio: 0.22,
  },
  {
    name: 'svchost.exe',
    path: 'C:\\Windows\\System32\\svchost.exe',
    weight: 0.03,
    upRatio: 0.3,
  },
]

function seededValue(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

export function generateMockSamples(nowTs: number = Date.now()): TrafficSample[] {
  const samples: TrafficSample[] = []
  const currentHour = dayjs(nowTs).startOf('hour')
  const totalHours = 30 * 24

  for (let offset = totalHours - 1; offset >= 0; offset -= 1) {
    const t = currentHour.subtract(offset, 'hour')
    const hour = t.hour()
    const hourTs = t.valueOf()

    // Realistic diurnal pattern: lower overnight, higher afternoon & evening
    const activity =
      hour >= 1 && hour <= 7
        ? 0.22
        : hour >= 19 && hour <= 23
          ? 1.38
          : hour >= 10 && hour <= 18
            ? 1.05
            : 0.65

    MOCK_NODES.forEach((node, nIdx) => {
      MOCK_PROCESSES.forEach((proc, pIdx) => {
        // Keep realistic affinity so not every process uses every node equally
        if (node.name === 'DIRECT' && proc.name === 'Telegram.exe') return
        if (node.name === 'DIRECT' && proc.name === 'Discord.exe') return
        if (node.name !== 'DIRECT' && proc.name === 'qbittorrent.exe' && nIdx > 1) {
          return
        }

        const r = seededValue(offset * 97 + nIdx * 31 + pIdx * 13)
        if (r < 0.34) return

        const baseMb = (12 + r * 44) * activity * node.weight * proc.weight * 0.24
        const download = Math.round(baseMb * MB)
        const upload = Math.round(download * (proc.upRatio * (0.75 + r * 0.5)))

        if (download + upload > 0) {
          samples.push({
            hourTs,
            nodeName: node.name,
            processName: proc.name,
            processPath: proc.path,
            upload,
            download,
          })
        }
      })
    })
  }

  return samples
}

export function computeCycleWindow(
  resetDay: number | null,
  nowTs: number,
): { cycleStartTs: number | null; nextResetTs: number | null; daysRemaining: number | null } {
  if (!resetDay || resetDay < 1 || resetDay > 28) {
    return { cycleStartTs: null, nextResetTs: null, daysRemaining: null }
  }

  const now = dayjs(nowTs)
  let cycleStart = now.date(resetDay).startOf('day')
  if (cycleStart.valueOf() > now.valueOf()) {
    cycleStart = cycleStart.subtract(1, 'month')
  }
  const nextReset = cycleStart.add(1, 'month')
  const daysRemaining = Math.max(1, Math.ceil(nextReset.diff(now, 'hour') / 24))

  return {
    cycleStartTs: cycleStart.valueOf(),
    nextResetTs: nextReset.valueOf(),
    daysRemaining,
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const val = bytes / 1024 ** exp
  const digits = exp === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2
  return `${val.toFixed(digits)} ${units[exp]}`
}

export function aggregateTrafficStats(params: {
  samples: TrafficSample[]
  range: TrafficRange
  includeDirect: boolean
  includeInner: boolean
  cycleRules: Record<string, NodeCycleRule>
  chainedNodes?: Record<string, string>
  selectedNode: string | null
  selectedProcess: string | null
  nowTs?: number
}): AggregatedTrafficView {
  const {
    samples,
    range,
    includeDirect,
    includeInner,
    cycleRules,
    chainedNodes = {},
    selectedNode,
    selectedProcess,
    nowTs = Date.now(),
  } = params

  const now = dayjs(nowTs)
  const todayStart = now.startOf('day').valueOf()
  const sevenDaysStart = now.subtract(6, 'day').startOf('day').valueOf()
  const thirtyDaysStart = now.subtract(29, 'day').startOf('day').valueOf()

  const selectedNodeRule = selectedNode ? cycleRules[selectedNode] : null
  const selectedNodeWin =
    range === 'cycle' && selectedNode
      ? computeCycleWindow(selectedNodeRule?.resetDay ?? 1, nowTs)
      : { cycleStartTs: null, nextResetTs: null, daysRemaining: null }

  const useCycleRange = range === 'cycle' && selectedNodeWin.cycleStartTs !== null

  // Step 1: filter by includeDirect / includeInner & time range
  const rangeSamples = samples.filter((s) => {
    if (!includeDirect && s.nodeName === 'DIRECT') return false
    if (!includeInner && s.processName === '内核内部') return false
    if (useCycleRange) {
      return s.nodeName === selectedNode && s.hourTs >= selectedNodeWin.cycleStartTs!
    }

    if (range === 'today') return s.hourTs >= todayStart
    if (range === '7d') return s.hourTs >= sevenDaysStart
    return s.hourTs >= thirtyDaysStart
  })

  // Step 2: aggregate node rows & process rows from rangeSamples
  const nodeMap = new Map<
    string,
    {
      upload: number
      download: number
      procs: Map<string, { upload: number; download: number }>
    }
  >()
  const procMap = new Map<
    string,
    {
      path: string
      upload: number
      download: number
      nodes: Map<string, { upload: number; download: number }>
    }
  >()

  let totalUpload = 0
  let totalDownload = 0

  for (const s of rangeSamples) {
    totalUpload += s.upload
    totalDownload += s.download

    let n = nodeMap.get(s.nodeName)
    if (!n) {
      n = { upload: 0, download: 0, procs: new Map() }
      nodeMap.set(s.nodeName, n)
    }
    n.upload += s.upload
    n.download += s.download
    const np = n.procs.get(s.processName) ?? { upload: 0, download: 0 }
    np.upload += s.upload
    np.download += s.download
    n.procs.set(s.processName, np)

    let p = procMap.get(s.processName)
    if (!p) {
      p = { path: s.processPath, upload: 0, download: 0, nodes: new Map() }
      procMap.set(s.processName, p)
    }
    p.upload += s.upload
    p.download += s.download
    const pn = p.nodes.get(s.nodeName) ?? { upload: 0, download: 0 }
    pn.upload += s.upload
    pn.download += s.download
    p.nodes.set(s.nodeName, pn)
  }

  const totalBytes = totalUpload + totalDownload

  const nodes: NodeStatRow[] = Array.from(nodeMap.entries())
    .map(([nodeName, item]) => {
      const total = item.upload + item.download
      const rule: NodeCycleRule = cycleRules[nodeName] ?? {
        nodeName,
        resetDay: null,
      }
      const win = computeCycleWindow(rule.resetDay ?? 1, nowTs)
      const cycleTotal =
        win.cycleStartTs !== null
          ? samples.reduce((acc, s) => {
              if (!includeInner && s.processName === '内核内部') return acc
              if (s.nodeName === nodeName && s.hourTs >= win.cycleStartTs!) {
                return acc + s.upload + s.download
              }
              return acc
            }, 0)
          : null
      const processes: SubShareItem[] = Array.from(item.procs.entries())
        .map(([name, val]) => {
          const subTotal = val.upload + val.download
          return {
            name,
            upload: val.upload,
            download: val.download,
            total: subTotal,
            ratio: total > 0 ? subTotal / total : 0,
          }
        })
        .sort((a, b) => b.total - a.total)

      return {
        nodeName,
        isDirect: nodeName === 'DIRECT',
        chainedViaGroup: chainedNodes[nodeName] ?? null,
        upload: item.upload,
        download: item.download,
        total,
        ratio: totalBytes > 0 ? total / totalBytes : 0,
        cycleRule: rule,
        cycleStartTs: win.cycleStartTs,
        nextResetTs: win.nextResetTs,
        daysRemaining: win.daysRemaining,
        cycleTotal,
        processes,
      }
    })
    .sort((a, b) => b.total - a.total)

  const processes: ProcessStatRow[] = Array.from(procMap.entries())
    .map(([processName, item]) => {
      const total = item.upload + item.download
      const nodeShares: SubShareItem[] = Array.from(item.nodes.entries())
        .map(([name, val]) => {
          const subTotal = val.upload + val.download
          return {
            name,
            upload: val.upload,
            download: val.download,
            total: subTotal,
            ratio: total > 0 ? subTotal / total : 0,
          }
        })
        .sort((a, b) => b.total - a.total)

      return {
        processName,
        processPath: item.path,
        topNode: nodeShares[0]?.name ?? '-',
        upload: item.upload,
        download: item.download,
        total,
        ratio: totalBytes > 0 ? total / totalBytes : 0,
        nodes: nodeShares,
      }
    })
    .sort((a, b) => b.total - a.total)

  // Step 3: build trend series (filtered by selectedNode / selectedProcess if active)
  const trendSamples = rangeSamples.filter((s) => {
    if (selectedNode && s.nodeName !== selectedNode) return false
    if (selectedProcess && s.processName !== selectedProcess) return false
    return true
  })

  const trend: TrendPoint[] = []
  if (!useCycleRange && range === 'today') {
    const byHour = new Map<number, { upload: number; download: number }>()
    for (const s of trendSamples) {
      const h = dayjs(s.hourTs).hour()
      const cur = byHour.get(h) ?? { upload: 0, download: 0 }
      cur.upload += s.upload
      cur.download += s.download
      byHour.set(h, cur)
    }
    const maxHour = now.hour()
    for (let h = 0; h <= maxHour; h += 1) {
      const cur = byHour.get(h) ?? { upload: 0, download: 0 }
      const label = `${String(h).padStart(2, '0')}:00`
      trend.push({
        key: label,
        label,
        fullLabel: `今日 ${label}`,
        upload: cur.upload,
        download: cur.download,
        total: cur.upload + cur.download,
      })
    }
  } else {
    const startDay = useCycleRange
      ? dayjs(selectedNodeWin.cycleStartTs!).startOf('day')
      : now.subtract(range === '7d' ? 6 : 29, 'day').startOf('day')
    const endDay = now.startOf('day')
    const daysCount = Math.max(1, endDay.diff(startDay, 'day') + 1)

    const byDay = new Map<string, { upload: number; download: number }>()
    for (const s of trendSamples) {
      const key = dayjs(s.hourTs).format('YYYY-MM-DD')
      const cur = byDay.get(key) ?? { upload: 0, download: 0 }
      cur.upload += s.upload
      cur.download += s.download
      byDay.set(key, cur)
    }
    for (let i = 0; i < daysCount; i += 1) {
      const d = startDay.add(i, 'day')
      const key = d.format('YYYY-MM-DD')
      const cur = byDay.get(key) ?? { upload: 0, download: 0 }
      trend.push({
        key,
        label: d.format('MM/DD'),
        fullLabel: d.format('YYYY-MM-DD'),
        upload: cur.upload,
        download: cur.download,
        total: cur.upload + cur.download,
      })
    }
  }

  return {
    totalUpload,
    totalDownload,
    totalBytes,
    activeNodeCount: nodes.length,
    activeProcessCount: processes.length,
    trend,
    nodes,
    processes,
  }
}
