import { z } from "zod";
import { storage } from "../storage";
import { broadcastMatchSnapshot } from "../realtime";

const fmTeamSchema = z.object({
  name: z.string().min(1),
  shortName: z.string().optional(),
  country: z.string().optional(),
  logo: z.string().optional().nullable(),
  score: z.number().int().min(0).optional(),
});

export const fmMatchUpdateSchema = z.object({
  matchId: z.union([z.string(), z.number()]).transform(String),
  status: z.string().optional(),
  statusText: z.string().optional(),
  minute: z.number().int().min(0).max(200).optional(),
  startTime: z.union([z.string(), z.date()]).optional(),
  competition: z.object({
    name: z.string().min(1),
    country: z.string().optional(),
  }).optional(),
  homeTeam: fmTeamSchema,
  awayTeam: fmTeamSchema,
  score: z
    .object({
      home: z.number().int().min(0).optional(),
      away: z.number().int().min(0).optional(),
    })
    .optional(),
});

export type FmMatchUpdate = z.infer<typeof fmMatchUpdateSchema>;

function inferStatus(rawStatus: string | undefined, minute?: number | null) {
  const normalized = rawStatus?.toLowerCase() ?? "";
  if (["in_progress", "playing", "live", "match_playing"].includes(normalized)) {
    return "LIVE";
  }
  if (["finished", "full_time", "ended"].includes(normalized)) {
    return "FINISHED";
  }
  if (["half_time", "interval"].includes(normalized)) {
    return "LIVE";
  }
  if (["pre_match", "scheduled", "pending"].includes(normalized)) {
    return "UPCOMING";
  }
  if (minute != null) {
    if (minute <= 0) return "UPCOMING";
    if (minute >= 120) return "FINISHED";
    return "LIVE";
  }
  return "UPCOMING";
}

function normaliseDate(value: string | Date | undefined): Date {
  if (!value) {
    return new Date();
  }
  if (value instanceof Date) {
    return value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function buildStatusText(minute?: number | null, fallback?: string | null) {
  if (minute == null) {
    return fallback ?? null;
  }
  if (minute >= 120) {
    return fallback ?? "FT";
  }
  const base = minute > 90 ? `90+${minute - 90}` : String(minute);
  return `${base}'`;
}

class FootballManagerIntegration {
  private fmToMatch = new Map<string, number>();

  async processMatchUpdate(payload: FmMatchUpdate) {
    const fmId = payload.matchId;
    const status = inferStatus(payload.status, payload.minute ?? null);
    const startTime = normaliseDate(payload.startTime);
    const league = await this.ensureLeague(payload);
    const homeTeam = await this.ensureTeam(payload.homeTeam, league.country, league.name);
    const awayTeam = await this.ensureTeam(payload.awayTeam, league.country, league.name);

    const scoreHome = payload.homeTeam.score ?? payload.score?.home ?? null;
    const scoreAway = payload.awayTeam.score ?? payload.score?.away ?? null;

    let matchId = this.fmToMatch.get(fmId);
    if (!matchId) {
      const match = await storage.createMatch({
        leagueId: league.id,
        startTime,
        status,
        homeTeamId: homeTeam?.id,
        awayTeamId: awayTeam?.id,
        homeTeamName: homeTeam ? undefined : payload.homeTeam.name,
        awayTeamName: awayTeam ? undefined : payload.awayTeam.name,
        homeScore: scoreHome ?? undefined,
        awayScore: scoreAway ?? undefined,
        isCustom: true,
      });
      matchId = match.id;
      this.fmToMatch.set(fmId, matchId);
      await this.ensureDefaultMarkets(matchId);
    } else {
      await storage.updateMatchStatus(matchId, status, scoreHome ?? undefined, scoreAway ?? undefined);
    }

    await broadcastMatchSnapshot(matchId, {
      reason: "fm24:update",
      liveMinute: payload.minute ?? null,
      liveStatusText: payload.statusText ?? buildStatusText(payload.minute, null),
      liveSource: "Football Manager 2024",
    });

    return { matchId };
  }

  private async ensureLeague(payload: FmMatchUpdate) {
    const fallbackCountry = payload.competition?.country ?? "Other";
    const leagueName = payload.competition?.name ?? "Football Manager 2024";
    const existing = await storage.findLeagueByName(leagueName);
    if (existing) return existing;

    return storage.createLeague({
      name: leagueName,
      country: fallbackCountry,
      isActive: true,
    });
  }

  private async ensureTeam(team: FmMatchUpdate["homeTeam"], defaultCountry: string | undefined, leagueName: string) {
    const existing = await storage.findTeamByName(team.name);
    if (existing) {
      if (!existing.logo && team.logo) {
        await storage.updateTeamLogo(existing.id, team.logo);
      }
      return existing;
    }

    try {
      return await storage.createTeam({
        name: team.name,
        shortName: team.shortName ?? team.name.slice(0, 3).toUpperCase(),
        country: team.country ?? defaultCountry ?? "Other",
        logo: team.logo ?? undefined,
        league: leagueName,
      });
    } catch (error) {
      console.error("Failed to create team from FM24 feed", error);
      return existing ?? null;
    }
  }

  private async ensureDefaultMarkets(matchId: number) {
    const markets = await storage.getMarketsByMatchId(matchId);
    if (markets.length > 0) return;

    const defaultOdds = [
      { type: "1", odds: 1.95 },
      { type: "X", odds: 3.4 },
      { type: "2", odds: 3.1 },
    ] as const;

    for (const market of defaultOdds) {
      await storage.createMarket({
        matchId,
        type: market.type,
        odds: market.odds,
        isLocked: false,
      });
    }
  }

  forgetMatch(matchId: number) {
    for (const [fmId, storedMatchId] of Array.from(this.fmToMatch.entries())) {
      if (storedMatchId === matchId) {
        this.fmToMatch.delete(fmId);
      }
    }
  }
}

export const fmIntegration = new FootballManagerIntegration();
