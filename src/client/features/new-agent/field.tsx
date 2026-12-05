import type { ReactNode } from 'react';

/** A form control with its label above it. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm">{label}{children}</label>;
}
