// The parts of Riot's answers the app can't do without.
import { all, isBool, isFilled, isNum, isRecord, isText, listOf, optional, shape, type Check } from "./answer";

export const isAccount = shape(all(isFilled, "puuid", "gameName", "tagLine"));
export const isPuuidOnly = shape({ puuid: isFilled });
export const isMatchIds = listOf(isFilled);
export const isSummoner = shape(all(isNum, "profileIconId", "summonerLevel"));
export const isMasteries = listOf(shape(all(isNum, "championId", "championLevel", "championPoints")));
export const isLeagueList = shape({ entries: listOf(isRecord) });

const isRankedEntry = shape({ ...all(isFilled, "tier", "rank"), ...all(isNum, "leaguePoints", "wins", "losses") });
/** Only solo and flex are read; other queues (Arena) come without a tier. */
export const isLeagueEntries = listOf(
  (e) =>
    isRecord(e) &&
    isText(e.queueType) &&
    (!["RANKED_SOLO_5x5", "RANKED_FLEX_SR"].includes(e.queueType as string) || isRankedEntry(e))
);

export const isCurrentGame = shape({
  gameId: isNum,
  // The puuid can be missing: bots, and players who hide their name.
  participants: listOf(shape(all(isNum, "championId", "teamId"))),
});

const isTeam = shape({
  teamId: isNum,
  win: isBool,
  objectives: shape(all(shape({ kills: isNum }), "baron", "dragon", "tower", "riftHerald", "inhibitor")),
});
/** Numbers every player of a game has, with the names Riot and the app share. */
const PLAYER = {
  puuid: isText,
  win: isBool,
  ...all(
    isNum,
    "participantId", "championId", "teamId", "kills", "deaths", "assists", "goldEarned", "champLevel",
    "totalDamageDealtToChampions", "totalDamageTaken", "visionScore"
  ),
};
export const isMatch = shape({
  metadata: shape({ matchId: isFilled }),
  info: shape({
    ...all(isNum, "gameDuration", "gameEndTimestamp", "queueId"),
    teams: listOf(isTeam),
    participants: listOf(
      shape({
        ...PLAYER,
        ...all(
          isNum,
          "totalMinionsKilled", "neutralMinionsKilled", "magicDamageDealtToChampions", "physicalDamageDealtToChampions",
          "damageDealtToObjectives", "wardsPlaced", "wardsKilled", "detectorWardsPlaced"
        ),
      }),
      1
    ),
  }),
});
export const isTimeline = shape({
  metadata: shape({ matchId: isFilled }),
  info: shape({
    participants: listOf(shape({ participantId: isNum, puuid: isText })),
    frames: listOf(shape({ timestamp: isNum, events: listOf(isRecord), participantFrames: isRecord })),
  }),
});

/** A game kept on this PC (the app's own form of it). */
export const isKeptMatch: Check = shape({
  matchId: isFilled,
  ...all(isNum, "durationSec", "endTsMs", "queueId"),
  teams: optional(listOf(isRecord)),
  participants: listOf(shape({ ...PLAYER, cs: isNum, items: listOf(isNum) }), 1),
});
