import { badRequest } from '../http/errors.js';

/**
 * Profile（局外永久成长）数据协议 v1。
 *
 * 与「当前冒险存档」（runs）严格区分：
 * - runs  = 一次冒险的进行中快照，可被覆盖、可删除，payload 完全不透明。
 * - Profile = 跨冒险累积的永久成长（天赋 / 技能树 / 已解锁角色 / 永久法术 / 局外资源 / 研究进度），
 *   每账号一份，结构必须可被服务端校验，未来由 Progression Core 作为权威写入方。
 *
 * 协议原则：
 * 1. 服务端校验结构（字段名、类型、范围、数量上限），不合规直接 400，不做「尽力修复」。
 * 2. 未知字段一律拒绝：Profile 是长期协议，静默丢弃字段会让客户端以为已保存。
 * 3. 写入前做规范化（数组排序去重、对象键排序），保证同内容同指纹，幂等重放可判定。
 * 4. 加字段/改语义必须提升 PROFILE_SCHEMA_VERSION，并写迁移。
 */
export const PROFILE_SCHEMA_VERSION = 1;

/** 服务端支持的最低 schemaVersion；低于它的数据不认，避免误解旧格式。 */
export const MIN_SUPPORTED_SCHEMA_VERSION = 1;

/** 合法 ID：字母数字开头，允许 . _ : -，总长 ≤ 64。用于天赋/角色/法术/资源/研究项目标识。 */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

/** 明确拒绝这些键名，防止原型污染把校验逻辑绕过。 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const PROFILE_LIMITS = {
  talentEntries: 256,
  characters: 64,
  skillTreeNodesPerCharacter: 128,
  unlockedCharacters: 64,
  unlockedSpells: 1024,
  resourceTypes: 64,
  researchProjects: 128,
  maxRank: 100_000,
  maxResourceAmount: 1_000_000_000_000,
  maxResearchLevel: 1_000,
  maxResearchPoints: 1_000_000_000_000,
} as const;

export interface TalentState {
  /** 天赋等级（0 表示已记录但未加点）。 */
  rank: number;
}

export interface CharacterProgress {
  /** 角色独立技能树：技能节点 -> 等级。 */
  skillTree: Record<string, number>;
  /** 首次解锁时间（毫秒时间戳）；null 表示未知。 */
  unlockedAt: number | null;
}

export interface ResearchProgress {
  /** 研究总等级。 */
  level: number;
  /** 已累积研究点。 */
  points: number;
  /** 各研究项目进度：项目 ID -> 已完成点数。 */
  projects: Record<string, number>;
  /** 当前进行中的研究项目 ID。 */
  activeProject: string | null;
}

export interface ProfileData {
  /** 全局天赋进度。 */
  talents: Record<string, TalentState>;
  /** 各角色独立技能树。 */
  characters: Record<string, CharacterProgress>;
  /** 已解锁角色 ID 集合（永久，只增不减）。 */
  unlockedCharacters: string[];
  /** 永久法术解锁集合（永久，只增不减）。 */
  unlockedSpells: string[];
  /** 局外资源仓库：资源 ID -> 数量。 */
  resources: Record<string, number>;
  /** 魔法研究进度。 */
  research: ResearchProgress;
}

export type ProfilePatch = Partial<{
  talents: Record<string, TalentState>;
  characters: Record<string, CharacterProgress>;
  unlockedCharacters: string[];
  unlockedSpells: string[];
  resources: Record<string, number>;
  research: Partial<ResearchProgress>;
}>;

/** 新账号的初始 Profile：所有成长归零。 */
export function defaultProfile(): ProfileData {
  return {
    talents: {},
    characters: {},
    unlockedCharacters: [],
    unlockedSpells: [],
    resources: {},
    research: { level: 0, points: 0, projects: {}, activeProject: null },
  };
}

function invalid(message: string, path: string): never {
  throw badRequest('invalid_profile', message, { path });
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(`${path} 必须是对象`, path);
  }
  return value as Record<string, unknown>;
}

function asInt(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    invalid(`${path} 必须是 ${min}-${max} 之间的整数`, path);
  }
  return value;
}

function asId(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    invalid(`${path} 不是合法标识符`, path);
  }
  return value;
}

/** 校验并规范化「ID -> 数字」映射（用于资源仓库、技能树、研究项目）。导出给冒险结算声明复用。 */
export function parseIdAmountMap(
  value: unknown,
  path: string,
  maxEntries: number,
  maxAmount: number,
): Record<string, number> {
  const record = asRecord(value, path);
  const keys = Object.keys(record);
  if (keys.length > maxEntries) {
    invalid(`${path} 条目数超过上限 ${maxEntries}`, path);
  }
  const result: Record<string, number> = {};
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) invalid(`${path} 含非法键名`, path);
    const id = asId(key, `${path} 的键`);
    // assignment 到普通对象后仍有键名风险，这里显式排除危险键（见上方 FORBIDDEN_KEYS）
    result[id] = asInt(record[key], `${path}.${key}`, 0, maxAmount);
  }
  return result;
}

/** 字符串数组：去重 + 排序，作为「永久解锁集合」的规范形态。导出给冒险结算声明复用。 */
export function parseIdSet(value: unknown, path: string, maxSize: number): string[] {
  if (!Array.isArray(value)) invalid(`${path} 必须是字符串数组`, path);
  const seen = new Set<string>();
  for (const item of value) seen.add(asId(item, `${path}[]`));
  if (seen.size > maxSize) invalid(`${path} 元素数超过上限 ${maxSize}`, path);
  return [...seen].sort();
}

function parseTalents(value: unknown): Record<string, TalentState> {
  const record = asRecord(value, 'profile.talents');
  const keys = Object.keys(record);
  if (keys.length > PROFILE_LIMITS.talentEntries) {
    invalid(`profile.talents 条目数超过上限 ${PROFILE_LIMITS.talentEntries}`, 'profile.talents');
  }
  const result: Record<string, TalentState> = {};
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) invalid('profile.talents 含非法键名', 'profile.talents');
    const id = asId(key, 'profile.talents 的键');
    const entry = asRecord(record[key], `profile.talents.${key}`);
    for (const field of Object.keys(entry)) {
      if (field !== 'rank') invalid(`profile.talents.${key} 含未知字段 ${field}`, `profile.talents.${key}`);
    }
    result[id] = { rank: asInt(entry.rank, `profile.talents.${key}.rank`, 0, PROFILE_LIMITS.maxRank) };
  }
  return result;
}

function parseCharacters(value: unknown): Record<string, CharacterProgress> {
  const record = asRecord(value, 'profile.characters');
  const keys = Object.keys(record);
  if (keys.length > PROFILE_LIMITS.characters) {
    invalid(`profile.characters 条目数超过上限 ${PROFILE_LIMITS.characters}`, 'profile.characters');
  }
  const result: Record<string, CharacterProgress> = {};
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) invalid('profile.characters 含非法键名', 'profile.characters');
    const id = asId(key, 'profile.characters 的键');
    const entry = asRecord(record[key], `profile.characters.${key}`);
    for (const field of Object.keys(entry)) {
      if (field !== 'skillTree' && field !== 'unlockedAt') {
        invalid(`profile.characters.${key} 含未知字段 ${field}`, `profile.characters.${key}`);
      }
    }
    const unlockedAt = entry.unlockedAt ?? null;
    if (unlockedAt !== null && (typeof unlockedAt !== 'number' || !Number.isInteger(unlockedAt) || unlockedAt < 0)) {
      invalid(`profile.characters.${key}.unlockedAt 必须是非负整数或 null`, `profile.characters.${key}.unlockedAt`);
    }
    result[id] = {
      skillTree: parseIdAmountMap(
        entry.skillTree ?? {},
        `profile.characters.${key}.skillTree`,
        PROFILE_LIMITS.skillTreeNodesPerCharacter,
        PROFILE_LIMITS.maxRank,
      ),
      unlockedAt: unlockedAt as number | null,
    };
  }
  return result;
}

function parseResearch(value: unknown, path = 'profile.research', requireAll = true): ResearchProgress {
  const record = asRecord(value, path);
  for (const field of Object.keys(record)) {
    if (!['level', 'points', 'projects', 'activeProject'].includes(field)) {
      invalid(`${path} 含未知字段 ${field}`, path);
    }
  }
  if (requireAll && (record.level === undefined || record.points === undefined)) {
    invalid(`${path} 必须包含 level 与 points`, path);
  }

  const activeProject = record.activeProject ?? null;
  if (activeProject !== null) {
    if (typeof activeProject !== 'string' || !ID_PATTERN.test(activeProject)) {
      invalid(`${path}.activeProject 必须是 null 或合法标识符`, `${path}.activeProject`);
    }
  }

  return {
    level: asInt(record.level ?? 0, `${path}.level`, 0, PROFILE_LIMITS.maxResearchLevel),
    points: asInt(record.points ?? 0, `${path}.points`, 0, PROFILE_LIMITS.maxResearchPoints),
    projects: parseIdAmountMap(
      record.projects ?? {},
      `${path}.projects`,
      PROFILE_LIMITS.researchProjects,
      PROFILE_LIMITS.maxResearchPoints,
    ),
    activeProject: activeProject as string | null,
  };
}


/** PATCH 用的研究进度解析：只返回请求里出现过的子字段，未出现的字段在合并时保持原值。 */
function parseResearchPatch(value: unknown, path: string): Partial<ResearchProgress> {
  const record = asRecord(value, path);
  const result: Partial<ResearchProgress> = {};
  for (const field of Object.keys(record)) {
    if (!['level', 'points', 'projects', 'activeProject'].includes(field)) {
      invalid(`${path} 含未知字段 ${field}`, path);
    }
  }
  if ('level' in record) {
    result.level = asInt(record.level, `${path}.level`, 0, PROFILE_LIMITS.maxResearchLevel);
  }
  if ('points' in record) {
    result.points = asInt(record.points, `${path}.points`, 0, PROFILE_LIMITS.maxResearchPoints);
  }
  if ('projects' in record) {
    result.projects = parseIdAmountMap(
      record.projects,
      `${path}.projects`,
      PROFILE_LIMITS.researchProjects,
      PROFILE_LIMITS.maxResearchPoints,
    );
  }
  if ('activeProject' in record) {
    const activeProject = record.activeProject;
    if (activeProject !== null && (typeof activeProject !== 'string' || !ID_PATTERN.test(activeProject))) {
      invalid(`${path}.activeProject 必须是 null 或合法标识符`, `${path}.activeProject`);
    }
    result.activeProject = activeProject as string | null;
  }
  return result;
}

/** 解析并对完整 Profile 文档做严格校验；未知域字段会报错。 */
export function parseProfileData(value: unknown): ProfileData {
  const record = asRecord(value, 'profile');
  for (const field of Object.keys(record)) {
    if (!['talents', 'characters', 'unlockedCharacters', 'unlockedSpells', 'resources', 'research'].includes(field)) {
      invalid(`profile 含未知域 ${field}`, 'profile');
    }
  }
  return {
    talents: parseTalents(record.talents ?? {}),
    characters: parseCharacters(record.characters ?? {}),
    unlockedCharacters: parseIdSet(record.unlockedCharacters ?? [], 'profile.unlockedCharacters', PROFILE_LIMITS.unlockedCharacters),
    unlockedSpells: parseIdSet(record.unlockedSpells ?? [], 'profile.unlockedSpells', PROFILE_LIMITS.unlockedSpells),
    resources: parseIdAmountMap(record.resources ?? {}, 'profile.resources', PROFILE_LIMITS.resourceTypes, PROFILE_LIMITS.maxResourceAmount),
    research: parseResearch(record.research ?? {}, 'profile.research'),
  };
}

/** 解析局部更新（PATCH）：只校验出现的域，未出现的域保持不变。 */
export function parseProfilePatch(value: unknown): ProfilePatch {
  const record = asRecord(value, 'patch');
  const patch: ProfilePatch = {};
  for (const field of Object.keys(record)) {
    switch (field) {
      case 'talents':
        patch.talents = parseTalents(record.talents);
        break;
      case 'characters':
        patch.characters = parseCharacters(record.characters);
        break;
      case 'unlockedCharacters':
        patch.unlockedCharacters = parseIdSet(record.unlockedCharacters, 'patch.unlockedCharacters', PROFILE_LIMITS.unlockedCharacters);
        break;
      case 'unlockedSpells':
        patch.unlockedSpells = parseIdSet(record.unlockedSpells, 'patch.unlockedSpells', PROFILE_LIMITS.unlockedSpells);
        break;
      case 'resources':
        patch.resources = parseIdAmountMap(record.resources, 'patch.resources', PROFILE_LIMITS.resourceTypes, PROFILE_LIMITS.maxResourceAmount);
        break;
      case 'research':
        patch.research = parseResearchPatch(record.research, 'patch.research');
        break;
      default:
        invalid(`patch 含未知域 ${field}`, 'patch');
    }
  }
  if (Object.keys(patch).length === 0) {
    invalid('patch 至少需要包含一个域', 'patch');
  }
  return patch;
}

function sortRecord<T>(record: Record<string, T>): Record<string, T> {
  const result: Record<string, T> = {};
  for (const key of Object.keys(record).sort()) result[key] = record[key] as T;
  return result;
}

/**
 * 把 PATCH 合并进当前 Profile。
 *
 * 合并语义（写进协议文档，避免前后端理解不一致）：
 * - map 类域（talents / characters / resources）：**按顶层 key 覆盖**，未提及的 key 保持不变。
 * - 集合类域（unlockedCharacters / unlockedSpells）：**并集**，永久解锁只增不减。
 * - research：按子字段覆盖，未提供的子字段保持不变。
 */
export function mergeProfilePatch(current: ProfileData, patch: ProfilePatch): ProfileData {
  const merged: ProfileData = {
    talents: { ...current.talents, ...(patch.talents ?? {}) },
    characters: { ...current.characters, ...(patch.characters ?? {}) },
    unlockedCharacters: [...new Set([...current.unlockedCharacters, ...(patch.unlockedCharacters ?? [])])].sort(),
    unlockedSpells: [...new Set([...current.unlockedSpells, ...(patch.unlockedSpells ?? [])])].sort(),
    resources: { ...current.resources, ...(patch.resources ?? {}) },
    research: {
      level: patch.research?.level ?? current.research.level,
      points: patch.research?.points ?? current.research.points,
      projects: { ...current.research.projects, ...(patch.research?.projects ?? {}) },
      activeProject:
        patch.research && 'activeProject' in patch.research
          ? (patch.research.activeProject ?? null)
          : current.research.activeProject,
    },
  };
  // PATCH 合并结果同样要走一遍完整校验：合并可能产生超限（例如 value 累加到上限外）
  return parseProfileData(merged);
}

/** 规范化序列化：键排序，用于入库与指纹计算。 */
export function serializeProfile(data: ProfileData): string {
  return JSON.stringify({
    talents: sortRecord(data.talents),
    characters: sortRecord(data.characters),
    unlockedCharacters: [...data.unlockedCharacters].sort(),
    unlockedSpells: [...data.unlockedSpells].sort(),
    resources: sortRecord(data.resources),
    research: {
      level: data.research.level,
      points: data.research.points,
      projects: sortRecord(data.research.projects),
      activeProject: data.research.activeProject,
    },
  });
}

/** 校验请求里的 schemaVersion；不支持的新版本明确拒绝，避免按旧规则误解新字段。 */
export function parseSchemaVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw badRequest('invalid_schema_version', 'schemaVersion 必须是整数', { supported: PROFILE_SCHEMA_VERSION });
  }
  if (value !== PROFILE_SCHEMA_VERSION) {
    throw badRequest('unsupported_profile_schema', `服务端只支持 schemaVersion=${PROFILE_SCHEMA_VERSION}`, {
      supported: PROFILE_SCHEMA_VERSION,
      received: value,
    });
  }
  return value;
}
