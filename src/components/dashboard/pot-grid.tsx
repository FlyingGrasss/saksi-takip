import { POTS } from "@/lib/pots";
import type { LastValid, Snapshot } from "@/lib/types";
import { PotCard } from "./pot-card";
import type { PotProfiles } from "./profiles";

export function PotGrid({
  snapshot,
  lastValid,
  pots,
}: {
  snapshot: Snapshot;
  lastValid: LastValid;
  pots: PotProfiles;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {POTS.map((pot) => (
        <PotCard
          key={pot.index}
          pot={pot}
          snapshot={snapshot}
          lastMv={lastValid.electrodeMv[pot.index] ?? null}
          pots={pots}
        />
      ))}
    </div>
  );
}
