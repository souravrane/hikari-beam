'use client'

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/** Fades a section up into place the first time it scrolls into view. */
export default function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'static' | 'hidden' | 'shown'>('static')

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Content already on screen at load stays put; only what is below animates in.
    if (element.getBoundingClientRect().top < window.innerHeight) return

    setState('hidden')
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState('shown')
          observer.disconnect()
        }
      },
      { threshold: 0.15 }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={`${className} ${
        state === 'static'
          ? ''
          : `transition-[transform,opacity] duration-700 ease-soft ${
              state === 'hidden' ? 'translate-y-8 opacity-0' : 'translate-y-0 opacity-100'
            }`
      }`}
    >
      {children}
    </div>
  )
}
