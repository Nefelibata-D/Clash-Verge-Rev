import { Box, Typography, alpha, useTheme } from '@mui/material'
import { useState } from 'react'

import { formatBytes } from './mock-data'
import type { TrendPoint } from './types'

interface TrendChartProps {
  points: TrendPoint[]
  height?: number
}

export const TrendChart = ({ points, height = 220 }: TrendChartProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  const maxTotal = Math.max(...points.map((p) => p.total), 1)
  const yTicks = [1, 0.5, 0]

  const downloadColor = isDark ? '#3B82F6' : '#2563EB'
  const uploadColor = isDark ? '#34D399' : '#10B981'
  const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.06)'
  const mutedText = theme.palette.text.secondary

  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null
  const labelStep =
    points.length <= 8 ? 1 : points.length <= 16 ? 2 : points.length <= 25 ? 4 : 5

  // Keep floating tooltip inside chart bounds horizontally
  const tooltipLeftPct =
    hoveredIdx !== null && points.length > 0
      ? ((hoveredIdx + 0.5) / points.length) * 100
      : 50
  const tooltipTransform =
    tooltipLeftPct < 18
      ? 'translateX(0%)'
      : tooltipLeftPct > 82
        ? 'translateX(-100%)'
        : 'translateX(-50%)'

  return (
    <Box sx={{ position: 'relative', width: '100%' }}>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'stretch' }}>
        {/* Y-axis ticks */}
        <Box
          sx={{
            width: 66,
            flexShrink: 0,
            height,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            pb: '28px',
            textAlign: 'right',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {yTicks.map((ratio) => (
            <Typography
              key={ratio}
              sx={{
                fontSize: 13,
                color: mutedText,
                lineHeight: 1,
                whiteSpace: 'nowrap',
              }}
            >
              {formatBytes(maxTotal * ratio)}
            </Typography>
          ))}
        </Box>

        {/* Bars + Grid + Floating Tooltip */}
        <Box sx={{ flex: 1, minWidth: 0, position: 'relative', height }}>
          {/* Floating tooltip */}
          {hovered && (
            <Box
              sx={{
                position: 'absolute',
                top: -6,
                left: `${tooltipLeftPct}%`,
                transform: tooltipTransform,
                zIndex: 10,
                pointerEvents: 'none',
                px: 1.5,
                py: 1,
                borderRadius: '8px',
                bgcolor: isDark ? '#181A24' : '#FFFFFF',
                border: `1px solid ${
                  isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)'
                }`,
                boxShadow: isDark
                  ? '0 8px 24px rgba(0,0,0,0.45)'
                  : '0 8px 20px rgba(15,23,42,0.08)',
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
                transition: 'left 120ms ease-out',
              }}
            >
              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>
                {hovered.fullLabel}
              </Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.75 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
                  <Box
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      bgcolor: downloadColor,
                    }}
                  />
                  <Typography sx={{ fontSize: 13 }}>
                    {formatBytes(hovered.download)}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
                  <Box
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      bgcolor: uploadColor,
                    }}
                  />
                  <Typography sx={{ fontSize: 13 }}>
                    {formatBytes(hovered.upload)}
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: 13, fontWeight: 700 }}>
                  {formatBytes(hovered.total)}
                </Typography>
              </Box>
            </Box>
          )}

          {/* Horizontal dashed grid lines */}
          <Box
            sx={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 28,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              pointerEvents: 'none',
            }}
          >
            {yTicks.map((ratio, idx) => (
              <Box
                key={ratio}
                sx={{
                  width: '100%',
                  borderBottom:
                    idx === yTicks.length - 1
                      ? `1px solid ${gridColor}`
                      : `1px dashed ${gridColor}`,
                }}
              />
            ))}
          </Box>

          {/* Bar columns */}
          <Box
            sx={{
              position: 'relative',
              display: 'flex',
              alignItems: 'flex-end',
              height: height - 28,
              gap: points.length > 20 ? '4px' : '10px',
              pt: '6px',
            }}
            onMouseLeave={() => setHoveredIdx(null)}
          >
            {points.map((point, idx) => {
              const totalPct = (point.total / maxTotal) * 100
              const downPct =
                point.total > 0 ? (point.download / point.total) * 100 : 0
              const upPct = point.total > 0 ? 100 - downPct : 0
              const isHovered = hoveredIdx === idx

              return (
                <Box
                  key={point.key}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  sx={{
                    flex: 1,
                    height: '100%',
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    borderRadius: '6px 6px 0 0',
                    bgcolor: isHovered
                      ? alpha(downloadColor, isDark ? 0.14 : 0.07)
                      : 'transparent',
                    transition: 'background-color 140ms ease',
                  }}
                >
                  <Box
                    sx={{
                      width: points.length > 20 ? '68%' : '46%',
                      maxWidth: 26,
                      minWidth: 5,
                      height: `${Math.max(totalPct, point.total > 0 ? 3 : 0)}%`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: upPct > 0 && downPct > 0 ? '2px' : 0,
                      transform: isHovered ? 'scaleY(1.02)' : 'scaleY(1)',
                      transformOrigin: 'bottom',
                      opacity: hoveredIdx !== null && !isHovered ? 0.45 : 1,
                      transition:
                        'height 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease, transform 140ms ease',
                    }}
                  >
                    {upPct > 0 && (
                      <Box
                        sx={{
                          height: `${upPct}%`,
                          bgcolor: uploadColor,
                          minHeight: 3,
                          borderRadius: '4px 4px 2px 2px',
                        }}
                      />
                    )}
                    {downPct > 0 && (
                      <Box
                        sx={{
                          height: `${downPct}%`,
                          bgcolor: downloadColor,
                          minHeight: 3,
                          borderRadius: upPct > 0 ? '2px 2px 3px 3px' : '4px 4px 3px 3px',
                        }}
                      />
                    )}
                  </Box>
                </Box>
              )
            })}
          </Box>

          {/* X-axis labels */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              height: 28,
              pt: '8px',
              gap: points.length > 20 ? '4px' : '10px',
            }}
          >
            {points.map((point, idx) => {
              const showLabel = idx % labelStep === 0 || idx === points.length - 1
              return (
                <Box
                  key={point.key}
                  sx={{
                    flex: 1,
                    textAlign: 'center',
                    overflow: 'visible',
                  }}
                >
                  {showLabel && (
                    <Typography
                      sx={{
                        fontSize: 13,
                        color: hoveredIdx === idx ? theme.palette.text.primary : mutedText,
                        fontWeight: hoveredIdx === idx ? 600 : 400,
                        whiteSpace: 'nowrap',
                        fontVariantNumeric: 'tabular-nums',
                        transition: 'color 120ms ease',
                      }}
                    >
                      {point.label}
                    </Typography>
                  )}
                </Box>
              )
            })}
          </Box>
        </Box>
      </Box>
    </Box>
  )
}
