import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  badge?: string;
}

export function EmptyState({ icon, title, description, badge }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-charcoal-700 bg-charcoal-900/60 px-6 py-12 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-charcoal-700 bg-charcoal-850 text-violet-400">
        {icon}
      </div>
      {badge && (
        <span className="mb-2 inline-flex items-center rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-violet-300">
          {badge}
        </span>
      )}
      <h3 className="text-base font-semibold text-ash-100">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ash-400">
        {description}
      </p>
    </div>
  );
}
