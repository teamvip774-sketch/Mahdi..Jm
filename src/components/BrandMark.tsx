export function BrandMark({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Archival contact-sheet frame */}
      <rect
        x="3.5"
        y="5.5"
        width="33"
        height="29"
        rx="4"
        fill="#FFFFFF"
        stroke="#1B2825"
        strokeWidth="1.75"
      />
      {/* Top film sprocket ticks */}
      <path
        d="M9 9.5H12.5M18.25 9.5H21.75M27.5 9.5H31"
        stroke="#1D6472"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* Open director's frame & lens center */}
      <rect
        x="9.5"
        y="13.5"
        width="21"
        height="14.5"
        rx="1.5"
        fill="#E3EFF1"
        stroke="#1D6472"
        strokeWidth="1.4"
      />
      <circle cx="20" cy="20.75" r="4.1" fill="#FFFFFF" stroke="#1D6472" strokeWidth="1.5" />
      <circle cx="20" cy="20.75" r="1.4" fill="#1B2825" />
      {/* Bottom archive rule */}
      <path d="M13 31.25H27" stroke="#9AA89D" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
