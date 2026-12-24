import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { EXPERIMENT_LINKS } from "./links";

export const metadata: Metadata = {
  title: "Deney",
  description: "Deneyin kurulumu, kayıtları, raporları ve ayarları",
};

export default function ExperimentPage() {
  return (
    <>
      <PageHeader title="Deney" description="Deneyin kurulumu, kayıtları, raporları ve ayarları." />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {EXPERIMENT_LINKS.map(({ href, label, description }) => (
          <li key={href}>
            <Link
              href={href}
              className="block h-full rounded-xl border border-line bg-surface px-4 py-3.5 transition-colors hover:border-line-hover"
            >
              <span className="block text-sm font-semibold text-ink">{label}</span>
              <span className="mt-1 block text-sm text-muted">{description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
