// AI coach using configurable provider (Groq free / Anthropic paid / Gemini free).
// Sends a structured match summary + optional history context, returns
// natural-language coaching advice.

import type { Insight } from "../engine/coachEngine";
import type { GpiScore } from "../engine/gpiEngine";
import type { MatchFull, MatchTimeline } from "./riotApi";
import { plainStyle } from "./aiStyle";
import { callAi, type AiProvider } from "./aiProvider";
import { buildProAnalytics } from "../engine/matchAnalytics";
import {
  professionalCoachSystemPrompt,
  professionalMatchPrompt,
} from "./aiPromptBuilder";
import { buildMemoryContext, saveMemory } from "./aiMemory";
import {
  bracketForTier,
  bracketLabel,
  benchmarkStats,
} from "../engine/rankBenchmarks";
import type { Role } from "../types/champion";

const LANE_ROLES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

/** One-line rank-relative read of a single match (this game vs your bracket).
 *  Empty string when the player isn't found. Pure + exported for tests. */
export function buildMatchBenchmarkLine(
  match: MatchFull,
  myPuuid: string,
  rankTier: string | null
): string {
  const me = match.participants.find((p) => p.puuid === myPuuid);
  if (!me) return "";
  const minutes = Math.max(1, match.durationSec / 60);
  const role = (LANE_ROLES.includes(me.position) ? me.position : "MIDDLE") as Role;
  const bracket = bracketForTier(rankTier);
  const list = benchmarkStats({
    bracket,
    role,
    cspm: me.cs / minutes,
    vspm: me.visionScore / minutes,
    dpm: me.deaths / minutes,
    kda: (me.kills + me.assists) / Math.max(1, me.deaths),
  });
  if (list.length === 0) return "";
  const parts = list.map((b) => `${b.label} ${b.verdict}`).join(", ");
  return `Esta partida vs tu rango (${bracketLabel(bracket)}): ${parts}.`;
}

export interface AiCoachInput {
  provider: AiProvider;
  apiKey: string;
  match: MatchFull;
  timeline: MatchTimeline;
  myPuuid: string;
  insights: Insight[];
  gpi: GpiScore | null;
  championName: string;
  opponentChampionName: string | null;
  championNamesById: Map<number, string>;
  rank?: { tier: string; division: string; lp: number } | null;
  language?: "es" | "en";
}

export interface AiTrendsInput {
  provider: AiProvider;
  apiKey: string;
  matches: Array<{
    championName: string;
    position: string;
    win: boolean;
    kda: string;
    cspm: number;
    durationMin: number;
    queueId: number;
  }>;
  /** Optional full-sample leak statistics (from leakEngine.summarizeLeakForAi).
   *  Grounds the AI in the win/loss deltas across ALL games, not just the
   *  15-match window it sees, so it can't hallucinate the main pattern. */
  leakSummary?: string;
  /** Optional auto-detected playstyle (archetype + key traits) so the AI tunes
   *  advice to HOW you play, not just your results. */
  playstyleSummary?: string;
  /** Optional rank-relative benchmark summary (your stats vs your bracket). */
  benchmarkSummary?: string;
  /** Optional longitudinal trend (older window vs newer window) so the coach
   *  reasons over the direction of travel, not just a static snapshot. */
  progressSummary?: string;
  language?: "es" | "en";
}

export interface LessonPlanInput {
  provider: AiProvider;
  apiKey: string;
  weakestArea: string | null;
  archetype: string;
  recentMatches: Array<{
    championName: string;
    position: string;
    win: boolean;
    kda: string;
  }>;
  /** Whose games these are: the plan's note is kept for that account. */
  account: string | null;
  /** Lane played most (TOP/JUNGLE/MIDDLE/BOTTOM/UTILITY): every day is for it. */
  mainRole?: string | null;
  /** The player's own averages, so goals start from where they are. */
  averages?: {
    games: number;
    wins: number;
    deathsPerGame: number;
    /** Null for supports, who don't farm. */
    cspm: number | null;
    visionPerMin: number | null;
  };
  language?: "es" | "en";
}

const PLAN_ROLE: Record<string, string> = {
  TOP: "top",
  JUNGLE: "jungla",
  MIDDLE: "mid",
  BOTTOM: "tirador (ADC)",
  UTILITY: "apoyo (support)",
};

export async function aiCoachAnalysis(input: AiCoachInput): Promise<string> {
  const analytics = buildProAnalytics(
    input.match,
    input.timeline,
    input.myPuuid,
    input.championNamesById
  );
  if (!analytics) throw new Error("No participant found");

  // Inject persistent memory so AI references past observations
  const memoryContext = await buildMemoryContext(8, input.myPuuid);
  const baseSystem = professionalCoachSystemPrompt({
    language: input.language ?? "es",
    rank: input.rank ?? null,
    position: analytics.position,
  });
  const systemPrompt = baseSystem + memoryContext;

  const benchLine = buildMatchBenchmarkLine(
    input.match,
    input.myPuuid,
    input.rank?.tier ?? null
  );
  const userPrompt =
    professionalMatchPrompt(
      analytics,
      input.insights,
      input.language ?? "es",
      input.rank ?? null
    ) + (benchLine ? `\n\n${benchLine}` : "");

  const response = await callAi({
    provider: input.provider,
    apiKey: input.apiKey,
    systemPrompt,
    userPrompt,
    maxTokens: 700,
    // Same game, same main point: at the default temperature only 10 of 20
    // games kept the same topic across two asks (eval 2026-11-17).
    temperature: 0.3,
  });

  // Auto-extract and save the main insight as memory for future sessions
  // (heuristic: first sentence of the response as the primary observation)
  const firstInsight = response.split(/[.!?]/)[0]?.trim().slice(0, 240);
  if (firstInsight) {
    await saveMemory({
      kind: "advice",
      category: input.insights[0]?.category,
      content: firstInsight,
      matchId: input.match.matchId,
      championId: analytics.myChampionId,
      account: input.myPuuid,
    });
  }

  return response;
}

/** Pure prompt builder for the trends coach — exported for tests. Grounds the
 *  model in the match list + (when available) the full-sample leak stats and
 *  the player's auto-detected playstyle, so the advice fits HOW you play. */
export function buildTrendsPrompts(input: AiTrendsInput): {
  system: string;
  user: string;
} {
  const wins = input.matches.filter((m) => m.win).length;
  const lines = input.matches
    .map(
      (m) =>
        `- ${m.championName} ${m.position}: ${m.win ? "W" : "L"} ${m.kda} | ${m.cspm.toFixed(1)} CS/m | ${m.durationMin.toFixed(0)}min`
    )
    .join("\n");

  const system = `Eres un coach profesional de League of Legends. Analizas TENDENCIAS, no partidas individuales. Identifica el patrón principal que explica los resultados (winrate, comportamiento, errores recurrentes, fortalezas) y da 2-3 acciones concretas para subir LP. Máximo 350 palabras. Idioma: ${input.language === "en" ? "English" : "Español"}.

${plainStyle(input.language === "en" ? "en" : "es")}`;

  const leakBlock = input.leakSummary
    ? `\n\nAnálisis estadístico (muestra completa, no solo las de arriba):\n${input.leakSummary}\n`
    : "";
  const styleBlock = input.playstyleSummary
    ? `\n\nTu estilo de juego (auto-detectado):\n${input.playstyleSummary}\n`
    : "";
  const benchBlock = input.benchmarkSummary
    ? `\n\nVs tu rango (estimado):\n${input.benchmarkSummary}\n`
    : "";
  const progressBlock = input.progressSummary
    ? `\n\nEvolución temporal:\n${input.progressSummary}\n`
    : "";

  const user = `Analiza la TENDENCIA de mis últimas ${input.matches.length} partidas:

Winrate: ${wins}/${input.matches.length} (${((wins / input.matches.length) * 100).toFixed(0)}%)

Partidas (más recientes primero):
${lines}${leakBlock}${styleBlock}${benchBlock}${progressBlock}
Identifica patrones (campeones que rinden mejor, roles fuertes/débiles, fugas de LP, hábitos repetidos). Si tienes el análisis estadístico, ÚSALO como ancla del patrón principal. Adapta el consejo a mi estilo de juego. Si tienes comparación con tu rango, prioriza cerrar las métricas por debajo de tu rango. Si tienes la evolución temporal, reconoce lo que YA mejoró (refuérzalo) y ataca lo que empeoró. Responde como un coach humano: foco en el patrón principal, NO listes todo. Dame 2-3 acciones concretas.`;

  return { system, user };
}

export async function aiTrendsAnalysis(input: AiTrendsInput): Promise<string> {
  if (input.matches.length < 5) {
    throw new Error("Se necesitan al menos 5 partidas");
  }
  const { system, user } = buildTrendsPrompts(input);
  return callAi({
    provider: input.provider,
    apiKey: input.apiKey,
    systemPrompt: system,
    userPrompt: user,
    maxTokens: 700,
  });
}

export async function aiLessonPlan(input: LessonPlanInput): Promise<string> {
  const lines = input.recentMatches
    .slice(0, 10)
    .map(
      (m) =>
        `- ${m.championName} ${m.position}: ${m.win ? "W" : "L"} ${m.kda}`
    )
    .join("\n");

  const systemPrompt = `Eres un coach pro de League of Legends. Diseñas planes de mejora de 7 días personalizados. El plan debe ser CONCRETO: cada día = 1 objetivo específico + 1 ejercicio medible. Total max 450 palabras. ${input.language === "en" ? "Respond in English." : "Responde en español de España: tú, nunca vos."}

${plainStyle(input.language === "en" ? "en" : "es", { closingTip: false })}`;

  const role = input.mainRole ? (PLAN_ROLE[input.mainRole] ?? input.mainRole) : null;
  const a = input.averages;
  const avgLine = a
    ? [
        `muero ${a.deathsPerGame.toFixed(1)} veces por partida`,
        a.cspm != null ? `${a.cspm.toFixed(1)} súbditos por minuto` : null,
        a.visionPerMin != null ? `${a.visionPerMin.toFixed(1)} de visión por minuto` : null,
        `gano ${a.wins} de ${a.games}`,
      ]
        .filter(Boolean)
        .join("; ")
    : null;
  // Labels the app reads to split the plan into day cards (lessonPlanParse).
  const en = input.language === "en";
  const L = en
    ? { day: "Day", goal: "Goal", drill: "Drill", check: "How to check", topic: "topic in 2-4 words", oneLine: "one sentence with a number", what: "what to do, one or two sentences", sentence: "one sentence" }
    : { day: "Día", goal: "Objetivo", drill: "Ejercicio", check: "Cómo comprobarlo", topic: "tema en 2-4 palabras", oneLine: "una frase con un número", what: "qué hacer, una o dos frases", sentence: "una frase" };

  // Rafael 1/12: a jungle main got a mid LeBlanc day, "8 deaths" as a goal
  // and 20 minions a minute in the jungle. Role, real averages and hard
  // limits keep the plan playable.
  const userPrompt = `Crea un plan de práctica de 7 días para mí.
${role ? `\nJuego de: ${role}.` : ""}
Mi estilo: ${input.archetype}
Mi mayor problema: ${input.weakestArea ?? "no identificado"}${avgLine ? `\nMis medias: ${avgLine}.` : ""}

Mis últimas partidas:
${lines}

Reglas:
${role ? `- Todos los días son para jugar de ${role}, con campeones de esa posición. No me mandes a otra línea.\n` : ""}- Cada objetivo parte de mis medias y pide una mejora pequeña que pueda lograr esta semana (por ejemplo, morir una o dos veces menos por partida). Nunca pidas más muertes, y nada imposible: nadie pasa de 10 súbditos por minuto.
- Un tema distinto cada día, empezando por mi mayor problema. El día 7 junta lo de la semana.
- Los ejercicios se hacen en partidas normales, clasificatorias o la herramienta de práctica, y se comprueban con el resumen de la partida.

Escribe exactamente así, 7 veces, sin nada antes ni después:
${L.day} 1: <${L.topic}>
${L.goal}: <${L.oneLine}>
${L.drill}: <${L.what}>
${L.check}: <${L.sentence}>`;

  const text = await callAi({
    provider: input.provider,
    apiKey: input.apiKey,
    systemPrompt,
    userPrompt,
    maxTokens: 1200,
  });

  // The plan itself is saved by the caller (LessonPlanView) — saving here too
  // stored every plan twice.
  await saveMemory({
    kind: "goal",
    category: input.weakestArea ?? undefined,
    content: `Plan de 7 días generado: foco en ${input.weakestArea ?? "mejora general"}`,
    account: input.account,
  });

  return text;
}
