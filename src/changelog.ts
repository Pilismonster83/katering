import type { Env } from "./types";

export interface ChangeEntry {
  unitId?: string | null;
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  field?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
}

function ser(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  return typeof v === "string" ? v : JSON.stringify(v);
}

export function changeStmt(env: Env, e: ChangeEntry): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO change_log (unit_id, user_id, action, entity, entity_id, field, old_value, new_value, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    e.unitId ?? null,
    e.userId ?? null,
    e.action,
    e.entity,
    e.entityId ?? null,
    e.field ?? null,
    ser(e.oldValue),
    ser(e.newValue),
    e.reason ?? null,
  );
}

export async function logChange(env: Env, e: ChangeEntry): Promise<void> {
  await changeStmt(env, e).run();
}

/** Mezőnkénti változásnapló-sorok: csak a ténylegesen változott mezőkről. */
export function diffStmts(
  env: Env,
  base: Omit<ChangeEntry, "field" | "oldValue" | "newValue">,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const k of Object.keys(after)) {
    const a = ser(before[k]);
    const b = ser(after[k]);
    if (a !== b) out.push(changeStmt(env, { ...base, field: k, oldValue: before[k], newValue: after[k] }));
  }
  return out;
}
