export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_URL: string;
  ENTRA_TENANT_ID: string;
  ENTRA_CLIENT_ID: string;
  ENTRA_CLIENT_SECRET: string;
  BOOTSTRAP_ADMIN_EMAILS: string;
}

export const ROLES = [
  "admin",
  "haccp_felelos",
  "konyhafelelos",
  "sushi_felelos",
  "muszakvezeto",
  "dolgozo",
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Adminisztrátor",
  haccp_felelos: "Üzletvezető – HACCP-felelős",
  konyhafelelos: "Konyhafelelős",
  sushi_felelos: "Sushi-felelős",
  muszakvezeto: "Műszakvezető pultos",
  dolgozo: "Dolgozó",
};

/** Ki férhet hozzá a back-office felülethez (naplók átnézése, eltérések lezárása, felhasználók). */
export const BACKOFFICE_ROLES: ReadonlySet<Role> = new Set([
  "admin",
  "haccp_felelos",
  "konyhafelelos",
  "sushi_felelos",
  "muszakvezeto",
]);

/** Ki kezelheti a felhasználókat. */
export const USER_ADMIN_ROLES: ReadonlySet<Role> = new Set(["admin", "haccp_felelos"]);

export interface User {
  id: string;
  display_name: string;
  auth_method: "m365" | "password";
  email: string | null;
  entra_oid: string | null;
  username: string | null;
  password_hash: string | null;
  must_change_password: number;
  role: Role;
  active: number;
  created_at: string;
  updated_at: string;
}

export type AppEnv = { Bindings: Env; Variables: { user: User } };
