"use client";

import { secondaryButtonClass } from "@/components/form-classes";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className={secondaryButtonClass}>
      PDF olarak kaydet / Yazdır
    </button>
  );
}
