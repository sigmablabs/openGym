// The IronWill logo: the mark (three rising bars on a 352×174 grid, square corners, brand mint) and
// the lockup (mark, then "Iron" plus "Will" in brand mint). IronWill is a fork of openGym; this
// replaces openGym's own mark and lockup, which are not ours to use. Brand colours,
// not the accent: the accent is the user's, the logo is not. Never mirrored in RTL.

const RECTS = [[80, 263, 96, 80], [208, 216, 96, 127], [336, 169, 96, 174]]

/** The mark alone, `height` px high (width follows, 352:174). `color` only for a one-colour use. */
export function BrandMark({ height = 24, color = '#3fd4a6', className, style }) {
  return (
    <svg className={className} viewBox="80 169 352 174" width={height * 352 / 174} height={height}
      fill={color} aria-hidden="true" focusable="false" style={{ flex: 'none', ...style }}>
      {RECTS.map(([x, y, w, h]) => <rect key={x + '-' + y} x={x} y={y} width={w} height={h} />)}
    </svg>
  )
}

/**
 * The lockup at `size` px type: mark 1.07× the type high, a gap of 0.2×, the mark's middle at
 * 0.36× above the baseline (opengym-logo-dark.svg). "open" follows the theme (index.css .brand-lockup).
 */
export default function BrandLogo({ size = 34, as: Tag = 'span', className = '', style }) {
  return (
    <Tag className={('brand-lockup ' + className).trim()} dir="ltr" style={{ fontSize: size, ...style }}>
      <svg className="brand-lockup-mark" viewBox="80 169 352 174" aria-hidden="true" focusable="false">
        {RECTS.map(([x, y, w, h]) => <rect key={x + '-' + y} x={x} y={y} width={w} height={h} />)}
      </svg>
      <span className="brand-lockup-open">Iron</span><span className="brand-lockup-gym">Will</span>
    </Tag>
  )
}
