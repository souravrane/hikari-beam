import Link from 'next/link'
import { GithubLogo } from '@phosphor-icons/react/dist/ssr'
import Logo from './Logo'

export default function Nav() {
  return (
    <nav
      aria-label="Main"
      className="fixed left-1/2 top-4 z-50 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-line bg-surface/70 p-2 backdrop-blur-md"
    >
      <Link
        href="/"
        className="title-4 flex items-center gap-2 rounded-lg px-2 py-1 text-ink transition-[background-color] duration-300 ease-soft hover:bg-raised"
      >
        <Logo size={24} />
        Hikari Beam
      </Link>
      <a
        href="https://github.com/souravrane/hikari-beam"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Hikari Beam on GitHub"
        className="rounded-lg p-2 text-muted transition-[background-color,color] duration-300 ease-soft hover:bg-raised hover:text-ink"
      >
        <GithubLogo size={20} aria-hidden />
      </a>
    </nav>
  )
}
