export function Logo({ size = 28 }: { size?: number }) {
  return (
    <div className="flex items-center gap-2.5">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
      >
        <defs>
          {/* Logo gradient in the brand colour (follows the user's pick).
            * ID kept as `logoGold` so existing path refs don't break. */}
          <linearGradient id="logoGold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: "var(--color-accent-soft)" }} />
            <stop offset="50%" style={{ stopColor: "var(--color-accent)" }} />
            <stop offset="100%" style={{ stopColor: "var(--color-accent-deep)" }} />
          </linearGradient>
          <linearGradient id="logoBg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1b1c25" />
            <stop offset="100%" stopColor="#14151c" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="7" fill="url(#logoBg)" />
        <circle cx="16" cy="16" r="10" fill="none" stroke="url(#logoGold)" strokeWidth="1.5" />
        <path
          d="M11 11 L16 21 L21 11"
          fill="none"
          stroke="url(#logoGold)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="24" cy="9" r="2.5" fill="#4c9bff" />
      </svg>
      <div className="leading-none">
        <p className="text-white text-[17px] font-semibold tracking-tight">
          Draftboard
        </p>
        <p className="text-[11px] text-white/40 mt-0.5">
          for League of Legends
        </p>
      </div>
    </div>
  );
}
