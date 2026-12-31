interface LogoProps {
  size?: number
  className?: string
}

/**
 * The Hikari Beam mark: an H whose crossbar is a beam of light.
 * The colours are fixed, not theme tokens, so the mark is the same
 * everywhere it appears (nav, favicon, link previews).
 */
export default function Logo({ size = 24, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden
      className={className}
    >
      <rect width="64" height="64" rx="16" fill="#131209" />
      <g strokeWidth="8" strokeLinecap="round">
        <path d="M21 16v32M43 16v32" stroke="#F5F5F0" />
        <path d="M21 39 43 25" stroke="#F5B63A" />
      </g>
    </svg>
  )
}
