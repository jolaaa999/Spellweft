const icons: Record<string, string> = {
  "skill.ember.focus": "fire", "skill.ember.wide": "multishot",
  "skill.ember.pierce": "projectile", "skill.ember.swift": "speed",
  "skill.ember.twin": "elemental-orb", "skill.ember.ignite": "meteor",
  "skill.ember.core": "explosion", "skill.ember.tide": "time", "skill.ember.surge": "vortex",
  "skill.frost.tune": "frost", "skill.frost.chime": "multishot", "skill.frost.crystal": "ore-blue",
  "skill.frost.thaw": "speed", "skill.frost.rime": "projectile", "skill.frost.echo": "time",
  "skill.frost.glacier": "magic-barrier", "skill.frost.hail": "meteor", "skill.frost.wintertide": "vortex",
  "skill.storm.coil": "rune", "skill.storm.forked": "lightning-chain", "skill.storm.charge": "lightning",
  "skill.storm.arc": "elemental-orb", "skill.storm.surge": "explosion", "skill.storm.thunder": "meteor",
  "skill.storm.resonance": "time", "skill.storm.flash": "speed", "skill.storm.horizon": "arcane-sigil",
  "talent.survival.vigor": "healing", "talent.survival.hide": "shield", "talent.survival.regen": "magic-barrier",
  "talent.magic.well": "arcane-well", "talent.magic.flow": "mana-potion", "talent.magic.edge": "arcane-sigil",
  "talent.explore.lightfoot": "speed", "talent.explore.magnet": "vortex",
  "talent.explore.fortune": "treasure", "talent.explore.pack": "backpack",
};

export function nodeArt(id: string): string {
  return "/assets/art/library/icons/" + (icons[id] ?? "arcane") + ".png";
}
