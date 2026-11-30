import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./types";
import { authRoutes } from "./routes/auth";
import { api } from "./routes/api";

const app = new Hono<AppEnv>();

app.use(
  "*",
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'", "https://login.microsoftonline.com"],
    },
  }),
);

// CSRF-védelem: módosító kérés csak a saját felületünkről jöhet.
app.use("*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    // Same-origin ellenőrzés: a böngésző által küldött Origin egyezzen a kérés saját címével.
    if (!origin || origin !== new URL(c.req.url).origin) {
      return c.json({ error: "Érvénytelen kérés (origin)." }, 403);
    }
  }
  await next();
});

app.route("/auth", authRoutes);
app.route("/api", api);

app.get("/api/*", (c) => c.json({ error: "Nincs ilyen végpont." }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Váratlan hiba történt." }, 500);
});

export default app;
