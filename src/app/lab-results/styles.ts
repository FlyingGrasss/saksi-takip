const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:opacity-60";

export const primaryButton = `${button} bg-ink text-white hover:bg-[#3f3f46]`;
export const secondaryButton = `${button} border border-line bg-surface text-ink hover:border-[#a1a1aa]`;
export const dangerButton = `${button} bg-[#b91c1c] text-white hover:bg-[#991b1b]`;

// 16px text: iOS zooms into anything smaller on focus.
export const controlClass =
  "mt-1 block h-10 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink transition-colors hover:border-[#a1a1aa] aria-invalid:border-[#b91c1c]";
