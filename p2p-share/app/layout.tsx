import type { Metadata, Viewport } from 'next'
import { Manrope } from 'next/font/google'
import Nav from './components/Nav'
import './globals.css'

const manrope = Manrope({ subsets: ['latin'], variable: '--font-sans', display: 'swap' })

const description =
  'Send a file straight from your browser to someone else. No upload, no account, nothing stored on a server.'

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  title: {
    default: 'Hikari Beam: send files directly between browsers',
    template: '%s · Hikari Beam',
  },
  description,
  openGraph: {
    title: 'Hikari Beam',
    description,
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Hikari Beam' }],
    type: 'website',
  },
  twitter: { card: 'summary_large_image', title: 'Hikari Beam', description, images: ['/og.png'] },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FAFAF7' },
    { media: '(prefers-color-scheme: dark)', color: '#131209' },
  ],
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>
        <a
          href="#main"
          className="btn btn-primary sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60]"
        >
          Skip to content
        </a>
        <div className="flex min-h-screen flex-col">
          <Nav />
          <main id="main" className="w-full flex-1 px-4 pb-16 pt-24">
            {children}
          </main>
          <footer className="px-4 pb-8">
            <p className="caption-2 text-center text-muted">
              Hikari Beam is open source.{' '}
              <a
                href="https://github.com/souravrane/hikari-beam"
                target="_blank"
                rel="noopener noreferrer"
                className="caption-1 text-ink underline underline-offset-4 transition-opacity duration-300 ease-soft hover:opacity-70"
              >
                View the code on GitHub
              </a>
            </p>
          </footer>
        </div>
      </body>
    </html>
  )
}
