import { queueLabel } from "../../data/queueNames";

/** Ranked queue names in the app's language (they matter most); the rest keep queueLabel. */
const RANKED_NAME: Record<number, "solo" | "flex" | "fives"> = { 420: "solo", 440: "flex", 710: "fives" };

export function queueName(t: (k: string) => string, queueId: number): string {
  const key = RANKED_NAME[queueId];
  return key ? t(`simpleHome.queues.${key}`) : queueLabel(queueId);
}
