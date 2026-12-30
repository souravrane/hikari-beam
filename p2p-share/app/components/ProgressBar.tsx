interface ProgressBarProps {
  /** 0 to 1 */
  value: number
  tone?: 'accent' | 'success' | 'muted'
  label: string
}

const TONES = {
  accent: 'bg-accent',
  success: 'bg-success',
  muted: 'bg-muted',
}

export default function ProgressBar({ value, tone = 'accent', label }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      className="h-2 w-full overflow-hidden rounded-full bg-raised"
    >
      <div
        className={`h-full w-full origin-left rounded-full transition-transform duration-500 ease-soft ${TONES[tone]}`}
        style={{ transform: `scaleX(${clamped})` }}
      />
    </div>
  )
}
