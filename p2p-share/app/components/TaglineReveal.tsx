'use client'

import { useEffect, useRef, useState } from 'react'

const MUTED_OPACITY = 0.3
const TIMED_STEP_MS = 60

/**
 * Large type that lights up one word at a time, in reading order, as the
 * section moves up the screen.
 */
export default function TaglineReveal({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const words = lines.map((line) => line.split(' '))
  const total = words.reduce((sum, line) => sum + line.length, 0)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setActive(total)
      return
    }

    const scrollable =
      document.documentElement.scrollHeight - window.innerHeight > window.innerHeight * 0.2
    if (!scrollable) {
      // Nothing to scroll: play the reveal once on a timer instead.
      let count = 0
      const timer = setInterval(() => {
        count += 1
        setActive(count)
        if (count >= total) clearInterval(timer)
      }, TIMED_STEP_MS)
      return () => clearInterval(timer)
    }

    let frame = 0
    const measure = () => {
      frame = 0
      const rect = element.getBoundingClientRect()
      const viewport = window.innerHeight
      // Starts as the block enters the lower part of the screen, finishes near the middle.
      const start = viewport * 0.9
      // On a short page the block never gets that high, so finish wherever
      // it sits once the page is scrolled all the way down.
      const scrollLeft =
        document.documentElement.scrollHeight - viewport - window.scrollY
      const finish = Math.max(viewport * 0.5 - rect.height, rect.top - scrollLeft + 8)
      const progress = finish >= start ? 1 : (start - rect.top) / (start - finish)
      const next = Math.round(Math.max(0, Math.min(1, progress)) * total)
      // Words only ever turn on, so scrolling back up does not replay it.
      setActive((current) => Math.max(current, next))
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [total])

  let index = 0
  return (
    <div ref={ref} className="heading-4 sm:heading-3 mx-auto max-w-[680px] text-center">
      <p>
        {words.map((line, lineIndex) => (
          <span key={lineIndex} className="block">
            {line.map((word) => {
              const position = index++
              return (
                <span
                  key={position}
                  className="transition-opacity duration-500 ease-soft"
                  style={{ opacity: position < active ? 1 : MUTED_OPACITY }}
                >
                  {word}{' '}
                </span>
              )
            })}
          </span>
        ))}
      </p>
    </div>
  )
}
