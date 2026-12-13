import { POTS } from "@/lib/pots";
import type { Reading } from "@/lib/types";
import { PotCard } from "./pot-card";

export function PotGrid({ readings }: { readings: Reading[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {POTS.map((pot) => (
        <PotCard key={pot.index} pot={pot} readings={readings} />
      ))}
    </div>
  );
}
