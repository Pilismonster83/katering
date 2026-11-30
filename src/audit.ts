import type { Env } from "./types";

export async function audit(
  env: Env,
  userId: string | null,
  action: string,
  entity: string | null,
  entityId: string | null,
  details?: unknown,
): Promise<void> {
  await env.DB.prepare("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?)")
    .bind(userId, action, entity, entityId, details === undefined ? null : JSON.stringify(details))
    .run();
}
