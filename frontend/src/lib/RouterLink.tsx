import type { AnchorHTMLAttributes, Ref } from 'react'
import { Link } from 'react-router-dom'

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string; ref?: Ref<HTMLAnchorElement> }

/** Astryx LinkProvider adapter: in-app paths navigate client-side, everything else stays a plain <a>. */
export function RouterLink({ href = '', ref, ...rest }: Props) {
  if (/^([a-z]+:|\/\/|#)/i.test(href) || rest.target === '_blank') return <a ref={ref} href={href} {...rest} />
  return <Link ref={ref} to={href} {...rest} />
}
