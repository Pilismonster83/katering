// Percenkénti időzített futás (4.5, 4.6): feladat-emlékeztető, műszak előtti emlékeztető, hiányzó kezdés,
// meg nem nyitott értesítés ismétlése és továbbítása.
import { authorityReminders } from "./routes/authority";
import { leaderReminders } from "./routes/leader";
import { regwatchScheduled } from "./routes/regwatch";
import type { Env, UnitRow } from "./types";
import { ROLE_AREA } from "./types";
import { addDays, localParts } from "./time";
import { computeTasks, type Area } from "./lists";
import { admins, inShift, notify, permHolders, pushAndMark, type NewNotif } from "./notify";
import { DAY_NAMES, parseSnap, slotSpan, weekRow, weekStartOf, type SnapSlot } from "./roster";
import { setting } from "./settings";
import { phaseDef, phaseOpen, type EventKind } from "./events";

const MIN = 60_000;

export async function runScheduled(env: Env, now = new Date()): Promise<Record<string, number>> {
  const units = (await env.DB.prepare("SELECT * FROM units").all<UnitRow>()).results;
  const out: Record<string, number> = { feladat: 0, emlekezteto: 0, hianyzo: 0, ismetles: 0, tovabbitas: 0, haccp: 0, rendezveny: 0, hatosag: 0, vezetoi: 0, jogszabaly: 0 };
  for (const u of units) {
    const parts = await Promise.allSettled([
      taskReminders(env, u, now),
      shiftReminders(env, u, now),
      missedStarts(env, u, now),
      escalate(env, u, now),
      haccpTimers(env, u, now),
      eventReminders(env, u, now),
      authorityReminders(env, u, now),
      leaderReminders(env, u, now),
      regwatchScheduled(env, u, now),
    ]);
    parts.forEach((p, i) => {
      if (p.status === "rejected") console.error("cron", i, p.reason);
    });
    const [t, r, m, e, h, ev, au, ld, rw] = parts.map((p) => (p.status === "fulfilled" ? p.value : null));
    out.rendezveny += (ev as number) ?? 0;
    out.hatosag += (au as number) ?? 0;
    out.vezetoi += (ld as number) ?? 0;
    out.jogszabaly += (rw as number) ?? 0;
    out.haccp += (h as number) ?? 0;
    out.feladat += (t as number) ?? 0;
    out.emlekezteto += (r as number) ?? 0;
    out.hianyzo += (m as number) ?? 0;
    if (e) {
      out.ismetles += (e as { repeated: number }).repeated;
      out.tovabbitas += (e as { forwarded: number }).forwarded;
    }
  }
  return out;
}

/** Feladat-emlékeztető annak, aki az adott szerepben műszakban van: esedékességkor és késéskor, egyszer. */
async function taskReminders(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const shift = await inShift(env, unit.id);
  if (!shift.length) return 0;
  const areas = [...new Set(shift.flatMap((s) => s.roles.map((r) => ROLE_AREA[r])))] as Area[];
  const board = await computeTasks(env, unit, now, areas);
  const t0 = now.getTime();
  const items: NewNotif[] = [];
  for (const t of board.tasks) {
    let state: "esedekes" | "kesik" | null = null;
    // Csak frissen esedékessé vagy késővé vált feladatról szólunk (utólag nem árasztjuk el a műszakot).
    if (t.state === "kesik" && t.lateAt && t0 - new Date(t.lateAt).getTime() < 60 * MIN) state = "kesik";
    else if (t.state === "esedekes" && t.daily && t.dueAt && t0 - new Date(t.dueAt).getTime() < 30 * MIN) state = "esedekes";
    if (!state) continue;
    for (const s of shift) {
      if (!s.roles.some((r) => ROLE_AREA[r] === t.area)) continue;
      items.push({
        userId: s.userId,
        kind: "feladat",
        title: `${state === "kesik" ? "Késik" : "Esedékes"}: ${t.title}`,
        body: t.detail,
        link: "#/",
        dedupeKey: `feladat:${board.day}:${t.key}:${state}`,
        escalate: state === "kesik",
      });
    }
  }
  return (await notify(env, unit.id, items)).length;
}

/** Közzétett műszakhelyek a megadott napokra. */
async function publishedSlots(env: Env, unitId: string, days: string[]): Promise<SnapSlot[]> {
  const out: SnapSlot[] = [];
  for (const ws of [...new Set(days.map(weekStartOf))]) {
    const snap = parseSnap(await weekRow(env, unitId, ws));
    if (snap) out.push(...snap.filter((s) => days.includes(s.day)));
  }
  return out;
}

/** Emlékeztető műszak előtt (Beállítások: pl. 12 és 1 órával), a beosztottnak. */
async function shiftReminders(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const hoursBefore = await setting<number[]>(env, unit.id, "muszak_elotti_emlekezteto_orak", [12, 1]);
  if (!hoursBefore.length) return 0;
  const today = localParts(now, unit.timezone).day;
  const max = Math.max(...hoursBefore);
  const days = Array.from({ length: Math.ceil(max / 24) + 2 }, (_, i) => addDays(today, i));
  const slots = (await publishedSlots(env, unit.id, days)).filter((s) => s.userId);
  const items: NewNotif[] = [];
  for (const s of slots) {
    const start = slotSpan(s, unit.timezone).start.getTime();
    for (const h of hoursBefore) {
      const at = start - h * 3600_000;
      // Az időpont elérésekor, legfeljebb fél óra késéssel (újraindításnál ne menjen ki régi emlékeztető).
      if (now.getTime() < at || now.getTime() > at + 30 * MIN || now.getTime() >= start) continue;
      items.push({
        userId: s.userId!,
        kind: "emlekezteto",
        title: `Műszakod lesz: ${DAY_NAMES[new Date(s.day + "T12:00:00Z").getUTCDay() || 7]} ${s.start}–${s.end}`,
        body: `${s.role === "pultos" ? "Pultos" : "Szakács"}${s.note ? ` · ${s.note}` : ""}`,
        link: `#/m/beosztas?het=${weekStartOf(s.day)}`,
        dedupeKey: `emlekezteto:${s.id}:${s.day}:${s.start}:${h}`,
      });
    }
  }
  return (await notify(env, unit.id, items)).length;
}

/** Hiányzó kezdés: a beosztott a kezdés után beállítható idővel sem indította el a műszakját → értesítés a vezetőnek. */
async function missedStarts(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const grace = await setting<number>(env, unit.id, "hianyzo_kezdes_perc", 15);
  const today = localParts(now, unit.timezone).day;
  const slots = (await publishedSlots(env, unit.id, [addDays(today, -1), today])).filter((s) => s.userId);
  let n = 0;
  for (const s of slots) {
    const sp = slotSpan(s, unit.timezone);
    if (now.getTime() < sp.start.getTime() + grace * MIN || now.getTime() > sp.end.getTime()) continue;
    const row = await env.DB.prepare("SELECT missed_alert_at, user_id FROM roster_slots WHERE id = ?").bind(s.id).first<{ missed_alert_at: string | null; user_id: string | null }>();
    if (!row || row.missed_alert_at || row.user_id !== s.userId) continue;
    const started = await env.DB.prepare("SELECT 1 FROM shifts WHERE user_id = ? AND unit_id = ? AND (status = 'nyitott' OR started_at >= ?) LIMIT 1")
      .bind(s.userId, unit.id, new Date(sp.start.getTime() - 3 * 3600_000).toISOString())
      .first();
    if (started) continue;
    await env.DB.prepare("UPDATE roster_slots SET missed_alert_at = ? WHERE id = ?").bind(now.toISOString(), s.id).run();
    const who = await env.DB.prepare("SELECT display_name FROM users WHERE id = ?").bind(s.userId).first<{ display_name: string }>();
    const to = await admins(env, unit.id);
    n += (
      await notify(
        env,
        unit.id,
        to.map((u) => ({
          userId: u,
          kind: "hianyzo" as const,
          title: `Nem kezdte el a műszakot: ${who?.display_name ?? "?"}`,
          body: `${s.role === "pultos" ? "Pultos" : "Szakács"}, ${s.day} ${s.start}–${s.end}. A kezdés óta ${grace} perc eltelt.`,
          link: "#/bo/muszakok",
          dedupeKey: `hianyzo:${s.id}:${s.day}`,
        })),
      )
    ).length;
  }
  return n;
}

/** Meg nem nyitott értesítés: a beállított idő után egyszer ismétel, újabb idő után továbbítja. */
async function escalate(env: Env, unit: UnitRow, now: Date): Promise<{ repeated: number; forwarded: number }> {
  const mins = await setting<number>(env, unit.id, "ertesites_ismetles_perc", 10);
  const limit = new Date(now.getTime() - mins * MIN).toISOString();
  const old = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const toRepeat = (
    await env.DB.prepare(
      "SELECT id, user_id FROM notifications WHERE unit_id = ? AND escalate = 1 AND opened_at IS NULL AND repeated_at IS NULL AND created_at <= ? AND created_at > ? LIMIT 50",
    )
      .bind(unit.id, limit, old)
      .all<{ id: string; user_id: string }>()
  ).results;
  for (const r of toRepeat) {
    await env.DB.prepare("UPDATE notifications SET repeated_at = ? WHERE id = ?").bind(now.toISOString(), r.id).run();
    await pushAndMark(env, r.user_id, [r.id]);
  }
  const toForward = (
    await env.DB.prepare(
      `SELECT n.id, n.user_id, n.title, n.link, u.display_name FROM notifications n JOIN users u ON u.id = n.user_id
       WHERE n.unit_id = ? AND n.escalate = 1 AND n.opened_at IS NULL AND n.repeated_at IS NOT NULL AND n.repeated_at <= ? AND n.forwarded_at IS NULL AND n.created_at > ? LIMIT 50`,
    )
      .bind(unit.id, limit, old)
      .all<{ id: string; user_id: string; title: string; link: string | null; display_name: string }>()
  ).results;
  let forwarded = 0;
  if (toForward.length) {
    const fw = await permHolders(env, unit.id, "tovabbitott");
    for (const r of toForward) {
      await env.DB.prepare("UPDATE notifications SET forwarded_at = ? WHERE id = ?").bind(now.toISOString(), r.id).run();
      forwarded += (
        await notify(
          env,
          unit.id,
          fw
            .filter((u) => u !== r.user_id)
            .map((u) => ({
              userId: u,
              kind: "tovabbitas" as const,
              title: `${r.display_name} nem nyitotta meg: ${r.title}`,
              body: `Az értesítést ${mins} perc után megismételtük, ${r.display_name} azóta sem nyitotta meg.`,
              link: r.link,
              sourceId: r.id,
              dedupeKey: `tovabbitas:${r.id}`,
            })),
        )
      ).length;
    }
  }
  return { repeated: toRepeat.length, forwarded };
}

/**
 * HACCP-időzítők (5. ütem): lehűtés 2 órás mérése, melegen tartás óránkénti mérése, sushi-rizs és felbontott hal
 * lejárta, ételminta megsemmisítése. A rögzítőnek és a konyhai műszakban lévőknek, egyszer.
 */
async function haccpTimers(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const rows = (
    await env.DB.prepare(
      `SELECT id, kind, title, user_id, due_kind, data FROM haccp_logs
       WHERE unit_id = ? AND pending = 1 AND due_at <= ? AND due_at > ? AND due_notified_at IS NULL LIMIT 50`,
    )
      .bind(unit.id, now.toISOString(), new Date(now.getTime() - 6 * 3600_000).toISOString())
      .all<{ id: string; kind: string; title: string; user_id: string | null; due_kind: string; data: string }>()
  ).results;
  if (!rows.length) return 0;
  const kitchen = (await inShift(env, unit.id)).filter((s) => s.roles.some((r) => ROLE_AREA[r] === "konyha")).map((s) => s.userId);
  const items: NewNotif[] = [];
  for (const r of rows) {
    await env.DB.prepare("UPDATE haccp_logs SET due_notified_at = ? WHERE id = ?").bind(now.toISOString(), r.id).run();
    const text = HACCP_TIMER_TEXT[`${r.kind}:${r.due_kind}`];
    if (!text) continue;
    const to = new Set([...kitchen, ...(r.user_id ? [r.user_id] : [])]);
    for (const u of to)
      items.push({
        userId: u,
        kind: "emlekezteto",
        title: `${text.title}: ${r.title}`,
        body: text.body,
        link: `#/m/haccp/${r.id}`,
        dedupeKey: `haccp:${r.id}:${r.due_kind}`,
        escalate: text.escalate,
      });
  }
  return (await notify(env, unit.id, items)).length;
}

const HACCP_TIMER_TEXT: Record<string, { title: string; body: string; escalate: boolean }> = {
  "lehutes:meres": { title: "Lehűtés: most esedékes a 2 órás mérés", body: "Mérd meg a maghőmérsékletet: 10 °C alatt kell lennie.", escalate: true },
  "hokezeles:ujrameres": { title: "Melegen tartás: mérd újra", body: "Óránként mérjük; legalább 63 °C kell.", escalate: false },
  "sushirizs:lejarat": { title: "Sushi-rizs: letelt a 3 óra", body: "A maradék rizs kuka; rögzítsd a maradékot.", escalate: true },
  "halbontas:lejarat": { title: "Hal: letelt a 24 óra", body: "Nyersen már nem adható. A lejáraton belül csak átsütve, különben selejt. Rögzítsd a maradék sorsát.", escalate: true },
  "etelminta:megsemmisites": { title: "Ételminta: letelt a 72 óra", body: "A minta megsemmisíthető; rögzítsd a megsemmisítést.", escalate: false },
};

/** Rendezvény-teendők (4.10): az esedékes vagy lejárt, nyitott tételről reggel 8 után egyszer értesítés megy
 *  a tétel felelősének (ha nincs, a rendezvény felelősének, ha az sincs, az adminoknak). Csak megnyílt szakaszból. */
async function eventReminders(env: Env, unit: UnitRow, now: Date): Promise<number> {
  const lp = localParts(now, unit.timezone);
  if (lp.time < "08:00") return 0;
  const rows = (
    await env.DB.prepare(
      `SELECT i.id, i.text, i.phase, i.due_day, i.owner_id, e.id AS event_id, e.name, e.day, e.kind, e.owner_id AS event_owner
       FROM event_items i JOIN events e ON e.id = i.event_id
       WHERE e.unit_id = ? AND e.status = 'tervezes' AND i.active = 1 AND i.done_at IS NULL AND i.notified_at IS NULL
         AND i.kind IN ('teendo', 'haccp') AND i.due_day IS NOT NULL AND i.due_day <= ? LIMIT 100`,
    )
      .bind(unit.id, lp.day)
      .all<{ id: string; text: string; phase: string; due_day: string; owner_id: string | null; event_id: string; name: string; day: string; kind: EventKind; event_owner: string | null }>()
  ).results.filter((r) => {
    const p = phaseDef(r.kind, r.phase);
    return !p || phaseOpen(p, r.day, lp.day).open;
  });
  if (!rows.length) return 0;
  const adm = rows.some((r) => !r.owner_id && !r.event_owner) ? await admins(env, unit.id) : [];
  // Személyenként és rendezvényenként egy értesítés (ne árassza el a telefont, ha egyszerre több tétel esedékes).
  const groups = new Map<string, { userId: string; eventId: string; name: string; day: string; texts: string[]; late: boolean }>();
  for (const r of rows)
    for (const u of r.owner_id ? [r.owner_id] : r.event_owner ? [r.event_owner] : adm) {
      const k = `${u}|${r.event_id}`;
      const g = groups.get(k) ?? { userId: u, eventId: r.event_id, name: r.name, day: r.day, texts: [], late: false };
      g.texts.push(r.text);
      g.late ||= r.due_day < lp.day;
      groups.set(k, g);
    }
  const items: NewNotif[] = [...groups.values()].map((g) => ({
    userId: g.userId,
    kind: "feladat" as const,
    title: (g.texts.length === 1 ? `${g.late ? "Lejárt" : "Ma esedékes"}: ${g.texts[0]}` : `${g.texts.length} rendezvény-teendő ${g.late ? "lejárt vagy " : ""}ma esedékes: ${g.name}`).slice(0, 200),
    body: g.texts.length === 1 ? `${g.name} (${g.day})` : g.texts.slice(0, 5).map((t) => `• ${t}`).join("\n") + (g.texts.length > 5 ? `\n… és még ${g.texts.length - 5}` : ""),
    link: `#/rendezveny/${g.eventId}`,
    dedupeKey: `rendezveny:${g.eventId}:${g.userId}:${lp.day}:${g.texts.length}`,
  }));
  await env.DB.batch(rows.map((r) => env.DB.prepare("UPDATE event_items SET notified_at = ? WHERE id = ?").bind(now.toISOString(), r.id)));
  return (await notify(env, unit.id, items)).length;
}
