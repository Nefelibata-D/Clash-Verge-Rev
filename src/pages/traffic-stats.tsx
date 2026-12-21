import {
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  CalendarMonthOutlined,
  CloseRounded,
  DataUsageRounded,
  DeleteOutlineRounded,
  KeyboardArrowDownRounded,
  KeyboardArrowRightRounded,
  SearchRounded,
} from '@mui/icons-material'
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
  MenuItem,
  Select,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from '@mui/material'
import dayjs from 'dayjs'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { BasePage } from '@/components/base'
import { CycleDialog } from '@/components/traffic-stats/cycle-dialog'
import {
  aggregateTrafficStats,
  formatBytes,
} from '@/components/traffic-stats/mock-data'
import {
  clearTrafficStatsRecords,
  fetchTrafficStatsSnapshot,
  saveTrafficNodeCycleRule,
} from '@/components/traffic-stats/service'
import { TrendChart } from '@/components/traffic-stats/trend-chart'
import type {
  BreakdownTab,
  NodeCycleRule,
  TrafficRange,
  TrafficSample,
} from '@/components/traffic-stats/types'

const RANGE_OPTIONS: { value: TrafficRange; label: string }[] = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'cycle', label: '按周期' },
]

const NODE_ACCENTS = ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#8B5CF6', '#64748B']

const TrafficStatsPage = () => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'

  const [range, setRange] = useState<TrafficRange>('7d')
  const [includeDirect, setIncludeDirect] = useState(false)
  const [includeInner, setIncludeInner] = useState(false)
  const [activeTab, setActiveTab] = useState<BreakdownTab>('nodes')
  const [searchText, setSearchText] = useState('')
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [selectedNode, setSelectedNode] = useState<string | null>(null)
  const [selectedProcess, setSelectedProcess] = useState<string | null>(null)
  const [showAllProcesses, setShowAllProcesses] = useState(false)
  const [samples, setSamples] = useState<TrafficSample[]>([])
  const [cycleRules, setCycleRules] = useState<Record<string, NodeCycleRule>>({})
  const [chainedNodes, setChainedNodes] = useState<Record<string, string>>({})
  const [editingRule, setEditingRule] = useState<NodeCycleRule | null>(null)
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [clearCycleRulesChecked, setClearCycleRulesChecked] = useState(false)
  const trendCardRef = useRef<HTMLDivElement | null>(null)

  const loadSnapshot = useCallback(async () => {
    try {
      const snapshot = await fetchTrafficStatsSnapshot()
      setSamples(snapshot.samples)
      const nextRules: Record<string, NodeCycleRule> = {}
      for (const rule of snapshot.cycleRules) {
        nextRules[rule.nodeName] = rule
      }
      setCycleRules(nextRules)
      const nextChained: Record<string, string> = {}
      for (const item of snapshot.chainedNodes) {
        nextChained[item.nodeName] = item.viaGroup
      }
      setChainedNodes(nextChained)
    } catch (err) {
      console.error('[traffic-stats] load snapshot failed:', err)
    }
  }, [])

  useEffect(() => {
    void loadSnapshot()
    const timer = window.setInterval(() => {
      void loadSnapshot()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [loadSnapshot])

  const canUseCycleRange = Boolean(selectedNode)

  const effectiveRange: TrafficRange =
    range === 'cycle' && !canUseCycleRange ? '7d' : range

  const allNodeNames = useMemo(() => {
    const names = new Set<string>()
    for (const s of samples) {
      if (!includeDirect && s.nodeName === 'DIRECT') continue
      if (!includeInner && s.processName === '内核内部') continue
      names.add(s.nodeName)
    }
    return Array.from(names)
  }, [samples, includeDirect, includeInner])

  const stats = useMemo(
    () =>
      aggregateTrafficStats({
        samples,
        range: effectiveRange,
        includeDirect,
        includeInner,
        cycleRules,
        chainedNodes,
        selectedNode,
        selectedProcess,
      }),
    [
      samples,
      effectiveRange,
      includeDirect,
      includeInner,
      cycleRules,
      chainedNodes,
      selectedNode,
      selectedProcess,
    ],
  )

  const selectTrendNode = (nodeName: string | null, scroll = false) => {
    setSelectedNode(nodeName)
    if (!nodeName) {
      if (range === 'cycle') setRange('7d')
    } else if (scroll) {
      trendCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      })
    }
  }

  const surfaceBg = isDark ? '#242632' : '#FFFFFF'
  const subtleBg = isDark ? '#1D1F28' : '#F8FAFC'
  const borderColor = isDark ? 'rgba(255, 255, 255, 0.09)' : '#E5E7EB'
  const mutedText = theme.palette.text.secondary
  const downloadColor = isDark ? '#3B82F6' : '#2563EB'
  const uploadColor = isDark ? '#34D399' : '#10B981'

  const normalizedQuery = searchText.trim().toLowerCase()

  const filteredNodes = useMemo(
    () =>
      normalizedQuery
        ? stats.nodes.filter((n) =>
            n.nodeName.toLowerCase().includes(normalizedQuery),
          )
        : stats.nodes,
    [stats.nodes, normalizedQuery],
  )

  const filteredProcesses = useMemo(
    () =>
      normalizedQuery
        ? stats.processes.filter(
            (p) =>
              p.processName.toLowerCase().includes(normalizedQuery) ||
              p.processPath.toLowerCase().includes(normalizedQuery),
          )
        : stats.processes,
    [stats.processes, normalizedQuery],
  )

  const DEFAULT_VISIBLE_PROCESSES = 10
  const visibleProcesses =
    normalizedQuery || showAllProcesses
      ? filteredProcesses
      : filteredProcesses.slice(0, DEFAULT_VISIBLE_PROCESSES)
  const hiddenProcessCount = filteredProcesses.length - visibleProcesses.length

  const handleSaveCycleRule = async (nextRule: NodeCycleRule) => {
    setCycleRules((prev) => ({
      ...prev,
      [nextRule.nodeName]: nextRule,
    }))
    try {
      await saveTrafficNodeCycleRule(nextRule.nodeName, nextRule.resetDay)
    } catch (err) {
      console.error('[traffic-stats] save cycle rule failed:', err)
      void loadSnapshot()
    }
  }

  const handleConfirmClear = async () => {
    try {
      await clearTrafficStatsRecords(clearCycleRulesChecked)
      setSamples([])
      setExpandedKey(null)
      setSelectedNode(null)
      setSelectedProcess(null)
      if (range === 'cycle') setRange('7d')
      if (clearCycleRulesChecked) {
        setCycleRules({})
      }
    } catch (err) {
      console.error('[traffic-stats] clear records failed:', err)
    } finally {
      setClearDialogOpen(false)
      setClearCycleRulesChecked(false)
    }
  }

  const handleToggleExpand = (key: string) => {
    setExpandedKey((prev) => (prev === key ? null : key))
  }

  const downloadRatio =
    stats.totalBytes > 0 ? Math.round((stats.totalDownload / stats.totalBytes) * 100) : 0
  const uploadRatio = stats.totalBytes > 0 ? 100 - downloadRatio : 0

  return (
    <BasePage
      title="流量统计"
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={includeDirect}
                onChange={(_, checked) => setIncludeDirect(checked)}
              />
            }
            label={
              <Typography sx={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                包含直连
              </Typography>
            }
            sx={{ m: 0 }}
          />
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={includeInner}
                onChange={(_, checked) => setIncludeInner(checked)}
              />
            }
            label={
              <Typography sx={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                包含内核
              </Typography>
            }
            sx={{ m: 0 }}
          />
          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              bgcolor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9',
              p: '3px',
              borderRadius: '10px',
              gap: '2px',
            }}
          >
            {RANGE_OPTIONS.map((opt) => {
              const isSelected = effectiveRange === opt.value
              const isCycleDisabled = opt.value === 'cycle' && !canUseCycleRange
              const btn = (
                <Box
                  key={opt.value}
                  component="button"
                  type="button"
                  disabled={isCycleDisabled}
                  onClick={() => {
                    if (!isCycleDisabled) setRange(opt.value)
                  }}
                  sx={{
                    appearance: 'none',
                    border: 'none',
                    outline: 'none',
                    px: 1.5,
                    py: 0.55,
                    fontSize: 13,
                    fontFamily: 'inherit',
                    fontWeight: isSelected ? 600 : 500,
                    borderRadius: '7px',
                    whiteSpace: 'nowrap',
                    cursor: isCycleDisabled ? 'not-allowed' : 'pointer',
                    color: isCycleDisabled
                      ? theme.palette.text.disabled
                      : isSelected
                        ? theme.palette.text.primary
                        : mutedText,
                    bgcolor: isSelected ? surfaceBg : 'transparent',
                    boxShadow: isSelected
                      ? isDark
                        ? '0 1px 3px rgba(0,0,0,0.4)'
                        : '0 1px 3px rgba(15,23,42,0.08)'
                      : 'none',
                    transition: 'background-color 140ms ease, color 140ms ease',
                    '&:hover': !isSelected && !isCycleDisabled
                      ? {
                          color: theme.palette.text.primary,
                          bgcolor: isDark
                            ? 'rgba(255,255,255,0.05)'
                            : 'rgba(15,23,42,0.04)',
                        }
                      : undefined,
                  }}
                >
                  {opt.label}
                </Box>
              )
              return isCycleDisabled ? (
                <Tooltip key={opt.value} title="先选择节点后可按周期查看">
                  <span style={{ display: 'inline-flex' }}>{btn}</span>
                </Tooltip>
              ) : (
                btn
              )
            })}
          </Box>
          <Tooltip title="清空流量记录">
            <IconButton
              size="small"
              onClick={() => setClearDialogOpen(true)}
              aria-label="清空流量记录"
              sx={{ color: mutedText }}
            >
              <DeleteOutlineRounded sx={{ fontSize: 19 }} />
            </IconButton>
          </Tooltip>
        </Box>
      }
      contentStyle={{ padding: '12px 10px 24px', boxSizing: 'border-box' }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* Summary KPI cards */}
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 1.5,
          }}
        >
          {[
            {
              label: '总流量',
              value: formatBytes(stats.totalBytes),
              badge: null,
              color: theme.palette.text.primary,
              iconBg: alpha(downloadColor, isDark ? 0.16 : 0.1),
              icon: <DataUsageRounded sx={{ fontSize: 18, color: downloadColor }} />,
            },
            {
              label: '下载流量',
              value: formatBytes(stats.totalDownload),
              badge: `${downloadRatio}%`,
              color: downloadColor,
              iconBg: alpha(downloadColor, isDark ? 0.16 : 0.1),
              icon: <ArrowDownwardRounded sx={{ fontSize: 18, color: downloadColor }} />,
            },
            {
              label: '上传流量',
              value: formatBytes(stats.totalUpload),
              badge: `${uploadRatio}%`,
              color: uploadColor,
              iconBg: alpha(uploadColor, isDark ? 0.16 : 0.1),
              icon: <ArrowUpwardRounded sx={{ fontSize: 18, color: uploadColor }} />,
            },
          ].map((metric) => (
            <Box
              key={metric.label}
              sx={{
                bgcolor: surfaceBg,
                border: `1px solid ${borderColor}`,
                borderRadius: '10px',
                px: 2.25,
                py: 1.75,
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
                transition: 'border-color 160ms ease',
                '&:hover': {
                  borderColor: alpha(downloadColor, 0.35),
                },
              }}
            >
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Typography sx={{ fontSize: 13, color: mutedText, whiteSpace: 'nowrap' }}>
                  {metric.label}
                </Typography>
                <Box
                  sx={{
                    width: 28,
                    height: 28,
                    borderRadius: '8px',
                    bgcolor: metric.iconBg,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {metric.icon}
                </Box>
              </Box>

              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 1,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <Typography
                  sx={{
                    fontSize: 22,
                    fontWeight: 700,
                    color: metric.color,
                    lineHeight: 1.15,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {metric.value}
                </Typography>
                {metric.badge && (
                  <Typography
                    sx={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: mutedText,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {metric.badge}
                  </Typography>
                )}
              </Box>
            </Box>
          ))}
        </Box>

        {/* Time trend panel */}
        <Box
          ref={trendCardRef}
          sx={{
            bgcolor: surfaceBg,
            border: `1px solid ${borderColor}`,
            borderRadius: '10px',
            p: 2.25,
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              mb: 2,
              flexWrap: 'wrap',
              gap: 1.5,
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.25,
                flexWrap: 'wrap',
              }}
            >
              <Typography sx={{ fontSize: 15, fontWeight: 700 }}>
                流量趋势
              </Typography>

              <Select
                size="small"
                value={selectedNode ?? '__all__'}
                onChange={(e) => {
                  const val = e.target.value
                  selectTrendNode(val === '__all__' ? null : val)
                }}
                sx={{
                  height: 30,
                  minWidth: 132,
                  fontSize: 13,
                  borderRadius: '7px',
                  '& .MuiSelect-select': {
                    py: 0.5,
                    px: 1.25,
                  },
                }}
              >
                <MenuItem value="__all__" sx={{ fontSize: 13 }}>
                  全部节点
                </MenuItem>
                {allNodeNames.map((name) => (
                  <MenuItem key={name} value={name} sx={{ fontSize: 13 }}>
                    {name}
                  </MenuItem>
                ))}
              </Select>

              {selectedProcess && (
                <Chip
                  size="small"
                  color="primary"
                  variant="outlined"
                  label={selectedProcess}
                  onDelete={() => setSelectedProcess(null)}
                  deleteIcon={<CloseRounded />}
                  sx={{ fontSize: 13, height: 28 }}
                />
              )}
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <Box
                  sx={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    bgcolor: downloadColor,
                  }}
                />
                <Typography sx={{ fontSize: 13, color: mutedText }}>下载</Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <Box
                  sx={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    bgcolor: uploadColor,
                  }}
                />
                <Typography sx={{ fontSize: 13, color: mutedText }}>上传</Typography>
              </Box>
            </Box>
          </Box>

          <TrendChart points={stats.trend} />
        </Box>

        {/* Breakdown panel (Nodes / Processes) */}
        <Box
          sx={{
            bgcolor: surfaceBg,
            border: `1px solid ${borderColor}`,
            borderRadius: '10px',
            overflow: 'hidden',
            minHeight: 340,
          }}
        >
          {/* Tabs + search toolbar */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 2,
              borderBottom: `1px solid ${borderColor}`,
              flexWrap: 'wrap',
              gap: 1.5,
            }}
          >
            <Tabs
              value={activeTab}
              onChange={(_, val: BreakdownTab) => {
                setActiveTab(val)
                setExpandedKey(null)
              }}
              sx={{
                minHeight: 46,
                '& .MuiTab-root': {
                  minHeight: 46,
                  fontSize: 14,
                  fontWeight: 600,
                  textTransform: 'none',
                  px: 2,
                },
              }}
            >
              <Tab value="nodes" label={`按节点 (${stats.nodes.length})`} />
              <Tab
                value="processes"
                label={`按进程 (${stats.processes.length})`}
              />
            </Tabs>

            <TextField
              size="small"
              placeholder={
                activeTab === 'nodes' ? '搜索节点' : '搜索进程'
              }
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              sx={{
                width: 200,
                my: 0.75,
                '& .MuiOutlinedInput-root': {
                  borderRadius: '8px',
                  fontSize: 13,
                },
              }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRounded sx={{ fontSize: 17, color: mutedText }} />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </Box>

          {/* Nodes table */}
          {activeTab === 'nodes' && (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow sx={{ bgcolor: subtleBg }}>
                    <TableCell
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        py: 1.25,
                      }}
                    >
                      节点名称
                    </TableCell>
                    <TableCell
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        py: 1.25,
                      }}
                    >
                      重置周期与占比
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      下载
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      上传
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      合计
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredNodes.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        align="center"
                        sx={{ py: 6, color: mutedText, fontSize: 13 }}
                      >
                        暂无流量记录
                      </TableCell>
                    </TableRow>
                  )}
                  {filteredNodes.map((row, idx) => {
                    const isExpanded = expandedKey === `node:${row.nodeName}`
                    const isSelected = selectedNode === row.nodeName
                    const accent = NODE_ACCENTS[idx % NODE_ACCENTS.length]
                    const ratioPct = row.ratio * 100

                    return (
                      <Fragment key={row.nodeName}>
                        <TableRow
                          hover
                          onClick={() => handleToggleExpand(`node:${row.nodeName}`)}
                          sx={{
                            cursor: 'pointer',
                            bgcolor: isSelected
                              ? alpha(downloadColor, isDark ? 0.14 : 0.06)
                              : 'inherit',
                            transition: 'background-color 140ms ease',
                          }}
                        >
                          <TableCell sx={{ py: 1.5, whiteSpace: 'nowrap' }}>
                            <Box
                              sx={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 1,
                              }}
                            >
                              {isExpanded ? (
                                <KeyboardArrowDownRounded
                                  sx={{ fontSize: 18, color: mutedText }}
                                />
                              ) : (
                                <KeyboardArrowRightRounded
                                  sx={{ fontSize: 18, color: mutedText }}
                                />
                              )}
                              <Box
                                sx={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: '50%',
                                  bgcolor: accent,
                                  flexShrink: 0,
                                }}
                              />
                              <Tooltip title={row.nodeName} placement="top-start">
                                <Typography
                                  sx={{
                                    fontSize: 14,
                                    fontWeight: 600,
                                    maxWidth: 220,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {row.nodeName}
                                </Typography>
                              </Tooltip>
                              {row.isDirect && (
                                <Chip
                                  size="small"
                                  label="直连"
                                  variant="outlined"
                                  sx={{ height: 22, fontSize: 13 }}
                                />
                              )}
                              {row.chainedViaGroup && (
                                <Chip
                                  size="small"
                                  label="链式"
                                  variant="outlined"
                                  sx={{
                                    height: 22,
                                    fontSize: 13,
                                    color: '#8B5CF6',
                                    borderColor: alpha('#8B5CF6', 0.4),
                                  }}
                                />
                              )}
                            </Box>
                          </TableCell>

                          <TableCell sx={{ py: 1.5, whiteSpace: 'nowrap' }}>
                            <Box
                              sx={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 0.75,
                                minWidth: 200,
                                maxWidth: 300,
                              }}
                            >
                              <Box
                                sx={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 1,
                                  fontVariantNumeric: 'tabular-nums',
                                }}
                              >
                                <Box
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setEditingRule(row.cycleRule)
                                  }}
                                  sx={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 0.5,
                                    color: row.cycleRule.resetDay
                                      ? theme.palette.text.primary
                                      : mutedText,
                                    borderRadius: '4px',
                                    '&:hover': {
                                      color: downloadColor,
                                    },
                                  }}
                                >
                                  <CalendarMonthOutlined
                                    sx={{
                                      fontSize: 15,
                                      color: row.cycleRule.resetDay
                                        ? downloadColor
                                        : mutedText,
                                    }}
                                  />
                                  <Typography
                                    sx={{ fontSize: 13, whiteSpace: 'nowrap' }}
                                  >
                                    每月 {row.cycleRule.resetDay ?? 1} 日重置
                                  </Typography>
                                </Box>

                                {row.cycleTotal !== null && (
                                  <Typography
                                    sx={{
                                      fontSize: 13,
                                      color: mutedText,
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    周期内 {formatBytes(row.cycleTotal)}
                                  </Typography>
                                )}
                              </Box>

                              <Box
                                sx={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 1.25,
                                }}
                              >
                                <Box
                                  sx={{
                                    flex: 1,
                                    height: 6,
                                    borderRadius: 99,
                                    bgcolor: isDark
                                      ? 'rgba(255,255,255,0.09)'
                                      : 'rgba(15,23,42,0.08)',
                                    overflow: 'hidden',
                                  }}
                                >
                                  <Box
                                    sx={{
                                      width: `${Math.max(ratioPct, row.total > 0 ? 2 : 0)}%`,
                                      height: '100%',
                                      borderRadius: 99,
                                      bgcolor: accent,
                                      transition: 'width 260ms ease',
                                    }}
                                  />
                                </Box>
                                <Typography
                                  sx={{
                                    fontSize: 13,
                                    color: mutedText,
                                    fontVariantNumeric: 'tabular-nums',
                                    whiteSpace: 'nowrap',
                                    minWidth: 42,
                                    textAlign: 'right',
                                  }}
                                >
                                  {ratioPct.toFixed(1)}%
                                </Typography>
                              </Box>
                            </Box>
                          </TableCell>

                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 14,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 1.5,
                            }}
                          >
                            {formatBytes(row.download)}
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 14,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 1.5,
                            }}
                          >
                            {formatBytes(row.upload)}
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 14,
                              fontWeight: 700,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 1.5,
                            }}
                          >
                            {formatBytes(row.total)}
                          </TableCell>
                        </TableRow>

                        <TableRow sx={{ bgcolor: subtleBg }}>
                          <TableCell
                            colSpan={5}
                            sx={{
                              p: 0,
                              borderBottom: isExpanded ? undefined : 'none',
                            }}
                          >
                            <Collapse in={isExpanded} timeout={180} unmountOnExit>
                              <Box sx={{ py: 1.75, px: 3 }}>
                                <Box
                                  sx={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    mb: 1.25,
                                    gap: 1,
                                  }}
                                >
                                  <Typography
                                    sx={{
                                      fontSize: 13,
                                      fontWeight: 600,
                                      fontVariantNumeric: 'tabular-nums',
                                    }}
                                  >
                                    进程分布
                                    {row.cycleStartTs
                                      ? `（自 ${dayjs(row.cycleStartTs).format('MM-DD')} 起）`
                                      : ''}
                                  </Typography>
                                  <Button
                                    size="small"
                                    variant={isSelected ? 'contained' : 'outlined'}
                                    disableElevation
                                    onClick={() =>
                                      selectTrendNode(
                                        isSelected ? null : row.nodeName,
                                        !isSelected,
                                      )
                                    }
                                    sx={{
                                      fontSize: 13,
                                      textTransform: 'none',
                                      borderRadius: '7px',
                                    }}
                                  >
                                    {isSelected ? '取消趋势筛选' : '只看该节点趋势'}
                                  </Button>
                                </Box>

                                <Box
                                  sx={{
                                    display: 'grid',
                                    gridTemplateColumns: {
                                      xs: '1fr',
                                      md: 'repeat(2, minmax(0, 1fr))',
                                    },
                                    gap: 1,
                                  }}
                                >
                                  {row.processes.slice(0, 6).map((proc) => (
                                    <Box
                                      key={proc.name}
                                      sx={{
                                        position: 'relative',
                                        overflow: 'hidden',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 1.5,
                                        py: 0.85,
                                        px: 1.5,
                                        bgcolor: surfaceBg,
                                        border: `1px solid ${borderColor}`,
                                        borderRadius: '8px',
                                      }}
                                    >
                                      <Box
                                        sx={{
                                          position: 'absolute',
                                          left: 0,
                                          top: 0,
                                          bottom: 0,
                                          width: `${Math.max(proc.ratio * 100, 2)}%`,
                                          bgcolor: alpha(
                                            accent,
                                            isDark ? 0.12 : 0.07,
                                          ),
                                          pointerEvents: 'none',
                                        }}
                                      />
                                      <Typography
                                        sx={{
                                          position: 'relative',
                                          fontSize: 13,
                                          fontWeight: 500,
                                          whiteSpace: 'nowrap',
                                          overflow: 'hidden',
                                          textOverflow: 'ellipsis',
                                        }}
                                      >
                                        {proc.name}
                                      </Typography>
                                      <Box
                                        sx={{
                                          position: 'relative',
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: 1.5,
                                          flexShrink: 0,
                                          fontVariantNumeric: 'tabular-nums',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        <Typography
                                          sx={{ fontSize: 13, color: mutedText }}
                                        >
                                          {(proc.ratio * 100).toFixed(1)}%
                                        </Typography>
                                        <Typography
                                          sx={{ fontSize: 13, fontWeight: 600 }}
                                        >
                                          {formatBytes(proc.total)}
                                        </Typography>
                                      </Box>
                                    </Box>
                                  ))}
                                </Box>
                              </Box>
                            </Collapse>
                          </TableCell>
                        </TableRow>
                      </Fragment>
                    )
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {/* Processes table */}
          {activeTab === 'processes' && (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow sx={{ bgcolor: subtleBg }}>
                    <TableCell
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        py: 1.25,
                      }}
                    >
                      进程名称
                    </TableCell>
                    <TableCell
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        py: 1.25,
                      }}
                    >
                      主要出口节点
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      下载
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      上传
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      合计
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontSize: 13,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        width: '1%',
                        py: 1.25,
                      }}
                    >
                      占比
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {visibleProcesses.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        align="center"
                        sx={{ py: 4, color: mutedText, fontSize: 13 }}
                      >
                        暂无流量记录
                      </TableCell>
                    </TableRow>
                  )}
                  {visibleProcesses.map((row, idx) => {
                    const isExpanded = expandedKey === `proc:${row.processName}`
                    const isSelected = selectedProcess === row.processName
                    const accent = NODE_ACCENTS[idx % NODE_ACCENTS.length]

                    return (
                      <Fragment key={row.processName}>
                        <TableRow
                          hover
                          onClick={() =>
                            handleToggleExpand(`proc:${row.processName}`)
                          }
                          sx={{
                            cursor: 'pointer',
                            bgcolor: isSelected
                              ? alpha(downloadColor, isDark ? 0.14 : 0.06)
                              : 'inherit',
                          }}
                        >
                          <TableCell sx={{ py: 1.5, whiteSpace: 'nowrap' }}>
                            <Box
                              sx={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 0.75,
                              }}
                            >
                              {isExpanded ? (
                                <KeyboardArrowDownRounded
                                  sx={{ fontSize: 18, color: mutedText }}
                                />
                              ) : (
                                <KeyboardArrowRightRounded
                                  sx={{ fontSize: 18, color: mutedText }}
                                />
                              )}
                              <Tooltip title={row.processPath || row.processName} placement="top-start">
                                <Typography
                                  sx={{
                                    fontSize: 14,
                                    fontWeight: 600,
                                    maxWidth: 220,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {row.processName}
                                </Typography>
                              </Tooltip>
                            </Box>
                          </TableCell>

                          <TableCell sx={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                            {row.topNode}
                          </TableCell>

                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 14,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 2,
                            }}
                          >
                            {formatBytes(row.download)}
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 14,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 2,
                            }}
                          >
                            {formatBytes(row.upload)}
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 14,
                              fontWeight: 700,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 2,
                            }}
                          >
                            {formatBytes(row.total)}
                          </TableCell>
                          <TableCell
                            align="right"
                            sx={{
                              fontSize: 13,
                              color: mutedText,
                              whiteSpace: 'nowrap',
                              fontVariantNumeric: 'tabular-nums',
                              px: 2,
                            }}
                          >
                            {(row.ratio * 100).toFixed(1)}%
                          </TableCell>
                        </TableRow>

                        <TableRow sx={{ bgcolor: subtleBg }}>
                          <TableCell
                            colSpan={6}
                            sx={{
                              p: 0,
                              borderBottom: isExpanded ? undefined : 'none',
                            }}
                          >
                            <Collapse in={isExpanded} timeout={180} unmountOnExit>
                              <Box sx={{ py: 1.75, px: 3 }}>
                                <Box
                                  sx={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    mb: 1.25,
                                    gap: 1,
                                  }}
                                >
                                  <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
                                    节点分布
                                  </Typography>
                                  <Button
                                    size="small"
                                    variant={isSelected ? 'contained' : 'outlined'}
                                    disableElevation
                                    onClick={() =>
                                      setSelectedProcess(
                                        isSelected ? null : row.processName,
                                      )
                                    }
                                    sx={{
                                      fontSize: 13,
                                      textTransform: 'none',
                                      borderRadius: '7px',
                                    }}
                                  >
                                    {isSelected ? '取消趋势筛选' : '只看该进程趋势'}
                                  </Button>
                                </Box>

                                <Box
                                  sx={{
                                    display: 'grid',
                                    gridTemplateColumns: {
                                      xs: '1fr',
                                      md: 'repeat(2, minmax(0, 1fr))',
                                    },
                                    gap: 1,
                                  }}
                                >
                                  {row.nodes.map((node) => (
                                    <Box
                                      key={node.name}
                                      sx={{
                                        position: 'relative',
                                        overflow: 'hidden',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 1.5,
                                        py: 0.85,
                                        px: 1.5,
                                        bgcolor: surfaceBg,
                                        border: `1px solid ${borderColor}`,
                                        borderRadius: '8px',
                                      }}
                                    >
                                      <Box
                                        sx={{
                                          position: 'absolute',
                                          left: 0,
                                          top: 0,
                                          bottom: 0,
                                          width: `${Math.max(node.ratio * 100, 2)}%`,
                                          bgcolor: alpha(
                                            accent,
                                            isDark ? 0.12 : 0.07,
                                          ),
                                          pointerEvents: 'none',
                                        }}
                                      />
                                      <Typography
                                        sx={{
                                          position: 'relative',
                                          fontSize: 13,
                                          fontWeight: 500,
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        {node.name}
                                      </Typography>
                                      <Box
                                        sx={{
                                          position: 'relative',
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: 1.5,
                                          fontVariantNumeric: 'tabular-nums',
                                          whiteSpace: 'nowrap',
                                        }}
                                      >
                                        <Typography
                                          sx={{ fontSize: 13, color: mutedText }}
                                        >
                                          {(node.ratio * 100).toFixed(1)}%
                                        </Typography>
                                        <Typography
                                          sx={{ fontSize: 13, fontWeight: 600 }}
                                        >
                                          {formatBytes(node.total)}
                                        </Typography>
                                      </Box>
                                    </Box>
                                  ))}
                                </Box>
                              </Box>
                            </Collapse>
                          </TableCell>
                        </TableRow>
                      </Fragment>
                    )
                  })}
                  {!normalizedQuery &&
                    filteredProcesses.length > DEFAULT_VISIBLE_PROCESSES && (
                      <TableRow>
                        <TableCell
                          colSpan={6}
                          align="center"
                          sx={{ py: 1, borderBottom: 'none' }}
                        >
                          <Button
                            size="small"
                            color="inherit"
                            onClick={() => setShowAllProcesses((prev) => !prev)}
                            sx={{
                              fontSize: 13,
                              color: mutedText,
                              textTransform: 'none',
                            }}
                          >
                            {hiddenProcessCount > 0
                              ? `展开其余 ${hiddenProcessCount} 个进程`
                              : '收起，仅显示前 10 个'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Box>
      </Box>

      <CycleDialog
        key={editingRule?.nodeName ?? 'none'}
        open={Boolean(editingRule)}
        rule={editingRule}
        onClose={() => setEditingRule(null)}
        onSave={(nextRule) => {
          void handleSaveCycleRule(nextRule)
        }}
      />

      <Dialog
        open={clearDialogOpen}
        onClose={() => setClearDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700, pb: 1 }}>
          清空本地流量记录
        </DialogTitle>
        <DialogContent sx={{ pt: '8px !important' }}>
          <Typography sx={{ fontSize: 14, color: 'text.secondary', mb: 1.5 }}>
            将删除所有已统计的节点与进程历史流量数据，删除后不可恢复。
          </Typography>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={clearCycleRulesChecked}
                onChange={(_, checked) => setClearCycleRulesChecked(checked)}
              />
            }
            label={
              <Typography sx={{ fontSize: 13 }}>
                同时清除各节点的每月重置日设置
              </Typography>
            }
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={() => setClearDialogOpen(false)}
            color="inherit"
            sx={{ fontSize: 13 }}
          >
            取消
          </Button>
          <Button
            onClick={() => {
              void handleConfirmClear()
            }}
            variant="contained"
            color="error"
            disableElevation
            sx={{ fontSize: 13 }}
          >
            确认清空
          </Button>
        </DialogActions>
      </Dialog>
    </BasePage>
  )
}

export default TrafficStatsPage
