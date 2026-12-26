import { createEnvelope, type ComponentSnapshotMap, type SaveEnvelope } from "../../src/envelope";
import { SAVE_SCHEMA_VERSION } from "../../src/version";

export function makeComponents(tick = 42): ComponentSnapshotMap {
  return {
    combat: {
      providerId: "combat",
      providerVersion: 1,
      simulationTick: tick,
      data: { hp: 100, enemies: [{ id: "e1", hp: 20 }], projectiles: [] },
    },
    spell: {
      providerId: "spell",
      providerVersion: 1,
      simulationTick: tick,
      data: { wandSlots: ["s.fire", null, null], mana: 88, castCooldown: 0 },
    },
  };
}

export function makeEnvelope(overrides: Partial<SaveEnvelope> = {}): SaveEnvelope {
  const tick = overrides.simulationTick ?? 42;
  return createEnvelope({
    schemaVersion: overrides.schemaVersion ?? SAVE_SCHEMA_VERSION,
    gameContentVersion: overrides.gameContentVersion ?? "content-1",
    worldGeneratorVersion: overrides.worldGeneratorVersion ?? "worldgen-1",
    worldSimulationVersion: overrides.worldSimulationVersion ?? "worldsim-1",
    spellEngineVersion: overrides.spellEngineVersion ?? "spell-1",
    runId: overrides.runId ?? "run-a",
    simulationTick: tick,
    revision: overrides.revision ?? 1,
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    savedAt: overrides.savedAt ?? "2026-01-01T00:01:00.000Z",
    components: overrides.components ?? makeComponents(tick),
  });
}
