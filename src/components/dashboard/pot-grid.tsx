import { POTS } from "@/lib/pots";
import type { Snapshot } from "@/lib/types";
import { PotCard } from "./pot-card";
import type { PotProfiles } from "./profiles";

export function PotGrid({ snapshot, pots }: { snapshot: Snapshot; pots: PotProfiles }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {POTS.map((pot) => (
        <PotCard key={pot.index} pot={pot} snapshot={snapshot} pots={pots} />
      ))}
    </div>
  );
}
