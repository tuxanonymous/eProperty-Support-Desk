export function BrandMonogram({ size = 36 }: { size?: number }) {
  return (
    <img
      src="/favicon.png"
      alt="eProperty"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full object-contain"
    />
  )
}
