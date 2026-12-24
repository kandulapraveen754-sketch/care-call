export const CARECALL_TAGLINE = "A caring hand in every emergency.";

interface BrandMarkProps {
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
}

const SIZE_MAP = {
  sm: { box: "h-8 w-8 rounded-lg", svg: "h-4 w-4", title: "text-base", sub: "text-[11px]" },
  md: { box: "h-10 w-10 rounded-xl", svg: "h-5 w-5", title: "text-lg", sub: "text-xs" },
  lg: { box: "h-12 w-12 rounded-2xl", svg: "h-6 w-6", title: "text-2xl", sub: "text-xs" },
};

export function BrandMark({ size = "md", showTagline = false }: BrandMarkProps) {
  const styles = SIZE_MAP[size];

  return (
    <div className="flex items-center gap-3 select-none">
      <div
        className={`${styles.box} relative flex shrink-0 items-center justify-center overflow-hidden border border-charcoal-700 bg-charcoal-850 shadow-glow-coral`}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-coral-500/25 via-ember-500/15 to-violet-500/30" />
        <svg
          viewBox="0 0 24 24"
          className={`relative ${styles.svg}`}
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="carecall-shield-grad" x1="3" y1="2" x2="21" y2="22">
              <stop offset="0%" stopColor="#FF5E62" />
              <stop offset="48%" stopColor="#FF8733" />
              <stop offset="100%" stopColor="#A052F5" />
            </linearGradient>
          </defs>
          <path
            d="M12 2.75L4.5 6.2V11.6C4.5 16.35 7.7 20.5 12 21.85C16.3 20.5 19.5 16.35 19.5 11.6V6.2L12 2.75Z"
            stroke="url(#carecall-shield-grad)"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M7.9 12.1H9.9L11.1 9.2L12.7 14.9L13.9 12.1H16.1"
            stroke="#34D399"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="min-w-0 leading-tight">
        <div className={`${styles.title} font-semibold tracking-tight text-ash-100`}>
          Care
          <span className="bg-gradient-to-r from-coral-400 via-ember-400 to-violet-400 bg-clip-text text-transparent">
            Call
          </span>
        </div>
        {showTagline && (
          <div className={`${styles.sub} truncate font-medium text-ash-400`}>
            {CARECALL_TAGLINE}
          </div>
        )}
      </div>
    </div>
  );
}
