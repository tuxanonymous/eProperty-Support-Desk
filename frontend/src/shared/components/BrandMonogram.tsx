export function BrandMonogram({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 38 38" fill="none" aria-hidden="true" className="shrink-0">
      <rect width="38" height="38" rx="10" fill="#132B5E" stroke="#3B82F6" strokeOpacity="0.45" />
      <path d="M9 28V15.5L16.5 11V28H9Z" fill="#93C5FD" />
      <path d="M18.5 28V9.5L29 14V28H18.5Z" fill="#60A5FA" />
      <rect x="11.5" y="17.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
      <rect x="11.5" y="21.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
      <rect x="21" y="15" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
      <rect x="24.8" y="15" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
      <rect x="21" y="19.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
      <rect x="24.8" y="19.5" width="2.5" height="2.5" rx="0.5" fill="#132B5E" />
      <circle cx="28" cy="10.5" r="4.5" fill="#FDE68A" stroke="#132B5E" strokeWidth="1.5" />
    </svg>
  )
}
