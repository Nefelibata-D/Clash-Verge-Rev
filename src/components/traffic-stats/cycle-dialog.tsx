import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
  alpha,
  useTheme,
} from '@mui/material'
import { useState } from 'react'

import type { NodeCycleRule } from './types'

interface CycleDialogProps {
  open: boolean
  rule: NodeCycleRule | null
  onClose: () => void
  onSave: (rule: NodeCycleRule) => void
}

const DAYS = Array.from({ length: 28 }, (_, i) => i + 1)

export const CycleDialog = ({ open, rule, onClose, onSave }: CycleDialogProps) => {
  const theme = useTheme()
  const isDark = theme.palette.mode === 'dark'
  const [resetDay, setResetDay] = useState<number | null>(
    rule?.resetDay ?? null,
  )

  if (!rule) return null

  const primary = theme.palette.primary.main
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : '#E5E7EB'

  const handleSave = () => {
    onSave({
      nodeName: rule.nodeName,
      resetDay,
    })
    onClose()
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontSize: 16, fontWeight: 700, pb: 1 }}>
        每月重置日
      </DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            mb: 1.5,
          }}
        >
          <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
            {rule.nodeName}
          </Typography>
          <Typography
            sx={{
              fontSize: 13,
              color: resetDay ? primary : 'text.secondary',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {resetDay ? `每月 ${resetDay} 日` : '默认每月 1 日'}
          </Typography>
        </Box>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            gap: 0.75,
          }}
        >
          {DAYS.map((day) => {
            const active = resetDay === day
            return (
              <Box
                key={day}
                component="button"
                type="button"
                onClick={() => setResetDay(active ? null : day)}
                sx={{
                  height: 34,
                  borderRadius: '7px',
                  border: `1px solid ${active ? primary : borderColor}`,
                  bgcolor: active
                    ? primary
                    : isDark
                      ? 'rgba(255,255,255,0.03)'
                      : '#FFFFFF',
                  color: active ? '#FFFFFF' : theme.palette.text.primary,
                  fontSize: 13,
                  fontWeight: active ? 700 : 500,
                  fontVariantNumeric: 'tabular-nums',
                  cursor: 'pointer',
                  transition: 'all 120ms ease',
                  '&:hover': {
                    borderColor: primary,
                    bgcolor: active ? primary : alpha(primary, isDark ? 0.16 : 0.08),
                  },
                }}
              >
                {day}
              </Box>
            )
          })}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, justifyContent: 'space-between' }}>
        <Button
          onClick={() => setResetDay(null)}
          color="inherit"
          disabled={resetDay === null}
          sx={{ fontSize: 13 }}
        >
          恢复默认
        </Button>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button onClick={onClose} color="inherit" sx={{ fontSize: 13 }}>
            取消
          </Button>
          <Button
            onClick={handleSave}
            variant="contained"
            disableElevation
            sx={{ fontSize: 13 }}
          >
            保存
          </Button>
        </Box>
      </DialogActions>
    </Dialog>
  )
}
