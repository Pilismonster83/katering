import type { Env } from "./types";

/** Egy beállítás értéke (JSON), vagy az alapérték, ha nincs megadva. */
export async function setting<T>(env: Env, unitId: string, key: string, fallback: T): Promise<T> {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE unit_id = ? AND key = ?").bind(unitId, key).first<{ value: string }>();
  try {
    return r ? (JSON.parse(r.value) as T) : fallback;
  } catch {
    return fallback;
  }
}
