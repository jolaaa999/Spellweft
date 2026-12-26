import {
  EMBERWRIGHT_TREE, FROSTBELL_TREE, STORMCALLER_TREE, createCharacterProgress, unlockSkillNode,
  type CharacterProgressState, type CharacterSkillTreeDefinition,
} from "@spellweft/progression-core";

const roster = [EMBERWRIGHT_TREE, FROSTBELL_TREE, STORMCALLER_TREE];
export function treeForWeaver(id?: string): CharacterSkillTreeDefinition {
  return roster.find(tree => tree.characterId === id) ?? EMBERWRIGHT_TREE;
}

/** 逐个重放已有的点亮顺序，校验依赖、互斥和花费，不改变档案里的技能点。 */
export function validCharacterSnapshot(value: CharacterProgressState | undefined): value is CharacterProgressState {
  if (!value || !Number.isSafeInteger(value.level) || value.level < 1 ||
    !Number.isSafeInteger(value.spentPoints) || value.spentPoints < 0 || !Array.isArray(value.unlocked)) return false;
  const tree = treeForWeaver(value.characterId);
  if (tree.characterId !== value.characterId || value.unlocked.length > tree.nodes.length) return false;
  let progress = createCharacterProgress(tree, value.level);
  for (const id of value.unlocked) {
    if (typeof id !== "string") return false;
    const result = unlockSkillNode({ [tree.characterId]: progress }, tree, id);
    if (!result.ok) return false;
    progress = result.progress;
  }
  return value.spentPoints === progress.spentPoints;
}

/** 复制原始选择，避免出发后大厅的响应式对象继续影响存档或法术。 */
export function freezeCharacter(id: string | undefined, proposed?: CharacterProgressState): CharacterProgressState {
  const tree = treeForWeaver(id);
  if (proposed?.characterId !== tree.characterId || !validCharacterSnapshot(proposed)) return createCharacterProgress(tree);
  return {
    characterId: tree.characterId, level: proposed.level, spentPoints: proposed.spentPoints,
    unlocked: [...proposed.unlocked],
  };
}
