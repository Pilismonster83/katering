import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./types";
import { authRoutes } from "./routes/auth";
import { requireActor } from "./context";
import { me } from "./routes/me";
import { shift } from "./routes/shift";
import { fridge } from "./routes/fridge";
import { deviations } from "./routes/deviations";
import { admin } from "./routes/admin";
import { reports } from "./routes/reports";
import { lists } from "./routes/lists";
import { adminLists } from "./routes/admin-lists";
import { scrap } from "./routes/scrap";
import { files } from "./routes/files";
import { journal } from "./routes/journal";
import { incidents } from "./routes/incidents";
import { roster } from "./routes/roster";
import { haccp } from "./routes/haccp";
import { cash } from "./routes/cash";
import { handover } from "./routes/handover";
import { authority, docs } from "./routes/authority";
import { knowledge } from "./routes/knowledge";
import { leader } from "./routes/leader";
import { planning } from "./routes/planning";
import { units } from "./routes/units";
import { offers } from "./routes/offers";
import { calendarApi, calendarFeed } from "./routes/calendar";
import { events } from "./routes/events";
import { marginApi } from "./routes/margin";
import { regwatchApi } from "./routes/regwatch";
import { devreqApi } from "./routes/devreq";
import { dashboardApi } from "./routes/dashboard";
import { stock } from "./routes/stock";
import { notifications, push, messages } from "./routes/notifications";
import { runScheduled } from "./cron";
import type { Env } from "./types";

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

// CSRF-védelem: módosító kérés csak a saját felületünkről jöhet (same-origin).
app.use("*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (!origin || origin !== new URL(c.req.url).origin) {
      return c.json({ error: "Érvénytelen kérés (origin)." }, 403);
    }
  }
  await next();
});

// A válaszokat a böngésző ne tárolja (személyes és naplóadatok).
app.use("/api/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.route("/auth", authRoutes);

const api = new Hono<AppEnv>();
api.use("*", requireActor);
api.route("/", me);
api.route("/shift", shift);
api.route("/fridge", fridge);
api.route("/deviations", deviations);
api.route("/scrap", scrap);
api.route("/files", files);
api.route("/journal", journal);
api.route("/incidents", incidents);
api.route("/roster", roster);
api.route("/haccp", haccp);
api.route("/cash", cash);
api.route("/handover", handover);
api.route("/authority", authority);
api.route("/docs", docs);
api.route("/knowledge", knowledge);
api.route("/leader", leader);
api.route("/availability", planning);
api.route("/units", units);
api.route("/offers", offers);
api.route("/calendar", calendarApi);
api.route("/events", events);
api.route("/margin", marginApi);
api.route("/regwatch", regwatchApi);
api.route("/devreq", devreqApi);
api.route("/dashboard", dashboardApi);
api.route("/stock", stock);
api.route("/notifications", notifications);
api.route("/push", push);
api.route("/messages", messages);
api.route("/admin/lists", adminLists);
api.route("/admin", admin);
api.route("/reports", reports);
api.route("/", lists);
api.all("*", (c) => c.json({ error: "Nincs ilyen végpont." }, 404));
app.route("/api", api);
// Naptár-feliratkozás: titkos linkkel, belépés nélkül (csak olvas).
app.route("/naptar", calendarFeed);

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Váratlan hiba történt." }, 500);
});

export default {
  fetch: app.fetch,
  // Percenkénti időzített futás: emlékeztetők, hiányzó kezdés, értesítés ismétlése és továbbítása.
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(env).then((r) => console.log("cron", JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
