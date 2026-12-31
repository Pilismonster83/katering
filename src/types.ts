export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_URL: string;
  /** További saját címek, ahonnan Microsoft-fiókkal be lehet lépni (vesszővel elválasztva). */
  APP_URLS_EXTRA?: string;
  ENTRA_TENANT_ID: string;
  ENTRA_CLIENT_ID: string;
  ENTRA_CLIENT_SECRET: string;
  /** Fényképek és okmányok (R2). Ha nincs beállítva, a feltöltés hibát ad, a többi működik. */
  FILES?: R2Bucket;
}

// --- Szerepek a specifikáció 2.1 pontja szerint ---

export const WORK_ROLES = ["pultos", "szakacs"] as const;
export type WorkRole = (typeof WORK_ROLES)[number];
export const WORK_ROLE_LABELS: Record<WorkRole, string> = { pultos: "Pultos", szakacs: "Szakács" };
/** Melyik munkaszerep melyik terület berendezéseit méri. */
export const ROLE_AREA: Record<WorkRole, "pult" | "konyha"> = { pultos: "pult", szakacs: "konyha" };

export const PERMS = [
  "sushi",
  "muszakfelelos",
  "kombinalt",
  "riasztas",
  "tovabbitott",
  "kassza",
  "kassza_megtekintes",
  "rendezveny",
] as const;
export type Perm = (typeof PERMS)[number];
export const PERM_LABELS: Record<Perm, string> = {
  sushi: "Sushi-felelős",
  muszakfelelos: "Műszakfelelős",
  kombinalt: "Kombinált műszak",
  riasztas: "Eltérés-riasztás címzettje",
  tovabbitott: "Továbbított értesítés címzettje",
  kassza: "Kasszazárás",
  kassza_megtekintes: "Kasszazárások megtekintése",
  rendezveny: "Rendezvényfelelős",
};

export const LEADER_ROLES = ["admin", "konyvelo"] as const;
export type LeaderRole = (typeof LEADER_ROLES)[number];
export const LEADER_LABELS: Record<LeaderRole | "superadmin", string> = {
  superadmin: "Szuperadmin (ügyvezető)",
  admin: "Admin (üzletvezető, HACCP-felelős)",
  konyvelo: "Könyvelő-bérszámfejtő",
};

export const EMPLOYMENT_LABELS = { alkalmazott: "Alkalmazott", efo: "Alkalmi (EFO)", diak: "Diákszövetkezeti" } as const;
export type Employment = keyof typeof EMPLOYMENT_LABELS;

// --- Adatbázis-sorok ---

export interface UserRow {
  id: string;
  display_name: string;
  auth_method: "m365" | "password";
  email: string | null;
  entra_oid: string | null;
  username: string | null;
  password_hash: string | null;
  must_change_password: number;
  is_superadmin: number;
  employment: Employment | null;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface MembershipRow {
  user_id: string;
  unit_id: string;
  leader_role: LeaderRole | null;
  work_roles: string; // JSON
  perms: string; // JSON
}

export interface UnitRow {
  id: string;
  name: string;
  company: string | null;
  address: string | null;
  felir: string | null;
  timezone: string;
  opening_hours: string; // JSON
  logo?: string | null;
}

export interface EquipmentRow {
  id: string;
  unit_id: string;
  code: string;
  kind: "huto" | "fagyaszto";
  area: "konyha" | "pult";
  location: string | null;
  name: string | null;
  contents: string | null;
  min_c: number | null;
  max_c: number | null;
  discard_above_c: number | null;
  active: number;
  sort: number;
}

export interface ShiftRow {
  id: string;
  unit_id: string;
  user_id: string;
  roles: string; // JSON
  started_at: string;
  closed_at: string | null;
  status: "nyitott" | "lezart" | "utolag_lezart" | "vezeto_zarta";
  close_note: string | null;
  closed_by: string | null;
}

/** A kérés kontextusa: ki, melyik egységben, milyen jogokkal. */
export interface Actor {
  user: UserRow;
  unit: UnitRow;
  isSuperadmin: boolean;
  leaderRole: LeaderRole | null;
  workRoles: WorkRole[];
  perms: Perm[];
}

export type AppEnv = { Bindings: Env; Variables: { user: UserRow; actor: Actor } };

/** Admin joggal: admin vagy szuperadmin (2.1 pont). */
export function isAdmin(a: Actor): boolean {
  return a.isSuperadmin || a.leaderRole === "admin";
}

/** Vezető (backoffice-hozzáférés): szuperadmin, admin, könyvelő. */
export function isLeader(a: Actor): boolean {
  return a.isSuperadmin || a.leaderRole !== null;
}

export function parseJsonArray<T extends string>(s: string | null | undefined, allowed: readonly T[]): T[] {
  try {
    const v = JSON.parse(s ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is T => (allowed as readonly string[]).includes(x)) : [];
  } catch {
    return [];
  }
}
