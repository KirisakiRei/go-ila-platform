'use client'

import NextLink from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode, type Ref } from 'react'
import { appUrl } from './app-links'

type CompatLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  to: string
  children?: ReactNode
  ref?: Ref<HTMLAnchorElement>
}

function isExternalOrAppTarget(to: string): boolean {
  return (
    to.startsWith('http://') ||
    to.startsWith('https://') ||
    to === '/app' ||
    to.startsWith('/app/')
  )
}

export function Link({ to, children, ...rest }: CompatLinkProps) {
  if (to === '/app' || to.startsWith('/app/')) {
    return (
      <a href={appUrl(to)} {...rest}>
        {children}
      </a>
    )
  }
  if (isExternalOrAppTarget(to)) {
    return (
      <a href={to} {...rest}>
        {children}
      </a>
    )
  }
  return (
    <NextLink href={to} {...rest}>
      {children}
    </NextLink>
  )
}

type NavLinkProps = Omit<CompatLinkProps, 'className'> & {
  end?: boolean
  className?: string | ((state: { isActive: boolean }) => string)
}

export function NavLink({ to, end, className, children, ...rest }: NavLinkProps) {
  const pathname = usePathname() || '/'
  const cleanPath = pathname !== '/' && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  const isActive = end ? cleanPath === to : cleanPath === to || cleanPath.startsWith(`${to}/`)
  const resolvedClass = typeof className === 'function' ? className({ isActive }) : className

  return (
    <NextLink href={to} className={resolvedClass} {...rest}>
      {children}
    </NextLink>
  )
}

export function useLocation(): { pathname: string; hash: string; search: string } {
  const pathname = usePathname() || '/'
  const [hash, setHash] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const sync = () => {
      setHash(window.location.hash)
      setSearch(window.location.search)
    }
    sync()
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [pathname])

  return { pathname, hash, search }
}

export function useNavigate() {
  const router = useRouter()
  return (to: string) => {
    if (to === '/app' || to.startsWith('/app/')) {
      window.location.assign(appUrl(to))
      return
    }
    router.push(to)
  }
}
