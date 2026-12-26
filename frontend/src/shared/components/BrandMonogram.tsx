export function BrandMonogram({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 38 38" fill="none" aria-hidden="true" className="shrink-0">
      <rect width="38" height="38" rx="10" fill="#132B5E" stroke="#3B82F6" strokeOpacity="0.45" />
      <path d="M10.5 14L19 9.5L27.5 14L19 18.5L10.5 14Z" fill="#FDE68A" />
      <path d="M13 17.5V24L19 27.5L25 24V17.5L19 20.8L13 17.5Z" fill="#93C5FD" />
    </svg>
  )
}
