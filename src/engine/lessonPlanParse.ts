// Splits a 7-day plan written by the AI into days, so each day reads as its
// own card (goal / drill / how to check) instead of one wall of text.
//
// Plans come in two shapes: the current one, a line per part
//   "Día 1: Menos muertes" / "Objetivo: …" / "Ejercicio: …" / "Cómo comprobarlo: …"
// and the older one, everything on one line
//   "- Día 1: objetivo = …; ejercicio = …; verifica …"
// Anything else returns null and is shown as plain text.

export interface PlanDay {
  day: number;
  /** Short headline when the plan has one ("Menos muertes"). */
  title: string;
  goal: string;
  drill: string;
  check: string;
}

const DAY_RE = /^\s*[-*•]?\s*\**\s*(?:d[ií]a|day)\s*(\d)\s*\**\s*[:.\-–—]?\s*/i;
// Label words in both languages, followed by ":" or "=". Only "verifica" /
// "comprueba" / "verify" may come bare, as the old plans wrote them
// ("verifica mirando el resumen…"); a bare "check" is just a word.
const PART_RE =
  /(?:^|[\s;.,])(?:(objetivo|goal|ejercicio|drill|exercise|c[oó]mo comprobarlo|c[oó]mo verificar(?:lo)?|how to check|check)\s*[=:]|(comprueba|verifica|verify)\b\s*[=:]?)\s*/gi;

function kind(word: string): "goal" | "drill" | "check" {
  const w = word.toLowerCase();
  if (w === "objetivo" || w === "goal") return "goal";
  if (w === "ejercicio" || w === "drill" || w === "exercise") return "drill";
  return "check";
}

function tidy(s: string): string {
  const t = s.replace(/\s+/g, " ").replace(/^[\s;:,.=\-–—]+|[\s;,\-–—]+$/g, "").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

function splitParts(body: string): { title: string; goal: string; drill: string; check: string } {
  const out = { title: "", goal: "", drill: "", check: "" };
  const hits: Array<{ kind: "goal" | "drill" | "check"; start: number; end: number }> = [];
  for (const m of body.matchAll(PART_RE)) {
    const k = kind(m[1] ?? m[2]);
    // First label of each kind wins; "check" words also appear inside drills.
    if (hits.some((h) => h.kind === k)) continue;
    const lead = m[0].length - m[0].trimStart().length;
    hits.push({ kind: k, start: m.index! + lead, end: m.index! + m[0].length });
  }
  hits.sort((a, b) => a.start - b.start);
  out.title = tidy(body.slice(0, hits[0]?.start ?? body.length));
  hits.forEach((h, i) => {
    out[h.kind] = tidy(body.slice(h.end, hits[i + 1]?.start ?? body.length));
  });
  return out;
}

export function parsePlan(text: string): PlanDay[] | null {
  const days: Array<{ day: number; body: string }> = [];
  for (const line of text.split(/\r?\n/)) {
    const m = DAY_RE.exec(line);
    if (m) {
      days.push({ day: Number(m[1]), body: line.slice(m[0].length) });
    } else if (days.length > 0 && line.trim()) {
      days[days.length - 1].body += "\n" + line.trim();
    }
  }
  const parsed = days.map(({ day, body }) => ({ day, ...splitParts(body) }));
  // Worth showing as cards only when most days came out with a goal.
  const good = parsed.filter((d) => d.goal);
  if (parsed.length < 3 || good.length < parsed.length - 1) return null;
  return parsed;
}
