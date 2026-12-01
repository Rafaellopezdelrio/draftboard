// How a game's result looks: blue win, red loss, grey remake (like the
// LoL client, a remake is neither).

import type { GameResult } from "../../engine/remake";

export const RESULT_BG: Record<GameResult, string> = {
  win: "bg-good",
  loss: "bg-bad",
  remake: "bg-white/30",
};

export const RESULT_TEXT: Record<GameResult, string> = {
  win: "text-good",
  loss: "text-bad",
  remake: "text-white/50",
};

/** Row tint, as "r g b". */
export const RESULT_TONE: Record<GameResult, string> = {
  win: "76 155 255",
  loss: "255 93 110",
  remake: "150 150 160",
};

/** i18n key for the full word (Victoria / Derrota / Rehecha). */
export const RESULT_KEY: Record<GameResult, string> = {
  win: "coach.victory",
  loss: "coach.defeat",
  remake: "coach.remake",
};
