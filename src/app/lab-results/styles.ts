const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:opacity-60";

export const primaryButton = `${button} bg-ink text-on-ink hover:bg-ink-hover`;
export const secondaryButton = `${button} border border-line bg-surface text-ink hover:border-line-hover`;
export const dangerButton = `${button} bg-danger-solid text-on-danger hover:bg-danger-solid-hover`;

// 16px text: iOS zooms into anything smaller on focus.
export const controlClass =
  "mt-1 block h-10 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink transition-colors hover:border-line-hover aria-invalid:border-danger";
