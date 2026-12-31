import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-[680px] flex-col items-center gap-4 pt-16 text-center">
      <p className="caption-1 text-muted">404</p>
      <h1 className="heading-3 hero-gradient">This page does not exist</h1>
      <p className="body-3 text-muted">
        The link may be mistyped. Room links look like /r/ followed by 8 letters or numbers.
      </p>
      <Link href="/" className="btn btn-primary">
        Go to the start page
      </Link>
    </div>
  )
}
