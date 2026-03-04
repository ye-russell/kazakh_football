import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFantasyTeamDto } from './dto/create-fantasy-team.dto';
import { UpdatePicksDto } from './dto/update-picks.dto';
import { UpdateLineupDto } from './dto/update-lineup.dto';

// Squad rules
const SQUAD_SIZE = 15;
const STARTING_SIZE = 11;
const BENCH_SIZE = 4;
const FIXED_FORMATION: Record<'GK' | 'DF' | 'MF' | 'FW', number> = {
  GK: 1,
  DF: 4,
  MF: 4,
  FW: 2,
};
const POSITION_LIMITS: Record<string, number> = { GK: 2, DF: 5, MF: 5, FW: 3 };
const MAX_PLAYERS_PER_TEAM = 3;
const STARTING_BUDGET = 100.0;

const GOAL_POINTS: Record<string, number> = { FW: 4, MF: 5, DF: 6, GK: 6 };

@Injectable()
export class FantasyService {
  constructor(private readonly prisma: PrismaService) {}

  async createTeam(userId: string, dto: CreateFantasyTeamDto) {
    const competition = await this.prisma.competition.findUnique({
      where: { code: dto.competition ?? 'kpl' },
    });

    if (!competition) {
      throw new NotFoundException('Competition not found');
    }

    // Check if user already has a team for this competition
    const existing = await this.prisma.fantasyTeam.findUnique({
      where: {
        userId_competitionId: {
          userId,
          competitionId: competition.id,
        },
      },
    });

    if (existing) {
      throw new BadRequestException(
        'You already have a fantasy team for this competition',
      );
    }

    return this.prisma.fantasyTeam.create({
      data: {
        userId,
        competitionId: competition.id,
        name: dto.name,
        budget: STARTING_BUDGET,
      },
      select: {
        id: true,
        name: true,
        budget: true,
        totalPoints: true,
        competition: { select: { code: true, name: true, season: true } },
      },
    });
  }

  async getMyTeam(userId: string, competition = 'kpl') {
    const comp = await this.prisma.competition.findUnique({
      where: { code: competition },
    });

    if (!comp) {
      throw new NotFoundException('Competition not found');
    }

    const team = await this.prisma.fantasyTeam.findUnique({
      where: {
        userId_competitionId: {
          userId,
          competitionId: comp.id,
        },
      },
      select: {
        id: true,
        name: true,
        budget: true,
        totalPoints: true,
        competition: { select: { code: true, name: true, season: true } },
        picks: {
          select: {
            id: true,
            isCaptain: true,
            isViceCaptain: true,
            position: true,
            player: {
              select: {
                id: true,
                name: true,
                number: true,
                position: true,
                price: true,
                team: { select: { id: true, name: true, shortName: true } },
              },
            },
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });

    if (!team) {
      return null;
    }

    return team;
  }

  async getTeamById(teamId: string) {
    const team = await this.prisma.fantasyTeam.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        name: true,
        budget: true,
        totalPoints: true,
        user: { select: { id: true, displayName: true } },
        competition: { select: { code: true, name: true, season: true } },
        picks: {
          select: {
            id: true,
            isCaptain: true,
            isViceCaptain: true,
            position: true,
            player: {
              select: {
                id: true,
                name: true,
                number: true,
                position: true,
                price: true,
                team: { select: { id: true, name: true, shortName: true } },
              },
            },
          },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });

    if (!team) {
      throw new NotFoundException('Fantasy team not found');
    }

    return team;
  }

  async updatePicks(userId: string, teamId: string, dto: UpdatePicksDto) {
    // Verify ownership
    const team = await this.prisma.fantasyTeam.findUnique({
      where: { id: teamId },
      select: { id: true, userId: true, competitionId: true },
    });

    if (!team) {
      throw new NotFoundException('Fantasy team not found');
    }

    if (team.userId !== userId) {
      throw new ForbiddenException('This is not your team');
    }

    // ── Squad lock: block changes while a round is in progress ──
    const liveOrPlayedMatch = await this.prisma.match.findFirst({
      where: {
        competitionId: team.competitionId,
        status: 'live',
      },
    });

    if (liveOrPlayedMatch) {
      throw new BadRequestException(
        'Squad changes are locked while matches are in progress',
      );
    }

    // Validate picks
    if (dto.picks.length !== SQUAD_SIZE) {
      throw new BadRequestException(
        `Squad must have exactly ${SQUAD_SIZE} players`,
      );
    }

    // Load player data
    const playerIds = dto.picks.map((p) => p.playerId);
    const uniqueIds = new Set(playerIds);
    if (uniqueIds.size !== playerIds.length) {
      throw new BadRequestException('Duplicate players in squad');
    }

    const players = await this.prisma.player.findMany({
      where: { id: { in: playerIds } },
      select: { id: true, price: true, teamId: true, position: true },
    });

    if (players.length !== SQUAD_SIZE) {
      throw new BadRequestException('One or more players not found');
    }

    const playerMap = new Map(players.map((p) => [p.id, p]));

    // Validate position limits
    const positionCounts: Record<string, number> = { GK: 0, DF: 0, MF: 0, FW: 0 };
    for (const pick of dto.picks) {
      positionCounts[pick.position] = (positionCounts[pick.position] || 0) + 1;
    }

    for (const [pos, limit] of Object.entries(POSITION_LIMITS)) {
      if ((positionCounts[pos] || 0) !== limit) {
        throw new BadRequestException(
          `Must have exactly ${limit} ${pos} players (got ${positionCounts[pos] || 0})`,
        );
      }
    }

    // Validate max players per team
    const teamCounts = new Map<string, number>();
    for (const pick of dto.picks) {
      const player = playerMap.get(pick.playerId)!;
      const count = (teamCounts.get(player.teamId) || 0) + 1;
      if (count > MAX_PLAYERS_PER_TEAM) {
        throw new BadRequestException(
          `Maximum ${MAX_PLAYERS_PER_TEAM} players from the same team`,
        );
      }
      teamCounts.set(player.teamId, count);
    }

    // Validate budget
    const totalCost = dto.picks.reduce((sum, pick) => {
      const player = playerMap.get(pick.playerId)!;
      return sum + player.price;
    }, 0);

    if (totalCost > STARTING_BUDGET) {
      throw new BadRequestException(
        `Squad cost (${totalCost.toFixed(1)}) exceeds budget (${STARTING_BUDGET})`,
      );
    }

    // Validate captain & vice-captain
    const captains = dto.picks.filter((p) => p.isCaptain);
    const viceCaptains = dto.picks.filter((p) => p.isViceCaptain);

    if (captains.length !== 1) {
      throw new BadRequestException('Must select exactly one captain');
    }
    if (viceCaptains.length !== 1) {
      throw new BadRequestException('Must select exactly one vice-captain');
    }
    if (captains[0].playerId === viceCaptains[0].playerId) {
      throw new BadRequestException(
        'Captain and vice-captain must be different players',
      );
    }

    // All validations passed — replace picks in a transaction
    await this.prisma.$transaction(async (tx) => {
      await tx.fantasyPick.deleteMany({ where: { fantasyTeamId: teamId } });

      await tx.fantasyPick.createMany({
        data: dto.picks.map((pick) => ({
          fantasyTeamId: teamId,
          playerId: pick.playerId,
          position: pick.position,
          isCaptain: pick.isCaptain ?? false,
          isViceCaptain: pick.isViceCaptain ?? false,
        })),
      });

      await tx.fantasyTeam.update({
        where: { id: teamId },
        data: { budget: STARTING_BUDGET - totalCost },
      });
    });

    return this.getMyTeam(userId, 'kpl');
  }

  async getLeaderboard(competition = 'kpl', teamId?: string) {
    const comp = await this.prisma.competition.findUnique({
      where: { code: competition },
    });

    if (!comp) {
      throw new NotFoundException('Competition not found');
    }

    const topTeams = await this.prisma.fantasyTeam.findMany({
      where: { competitionId: comp.id },
      select: {
        id: true,
        name: true,
        totalPoints: true,
        user: { select: { id: true, displayName: true } },
      },
      orderBy: [{ totalPoints: 'desc' }, { id: 'asc' }],
      take: 20,
    });

    const top = topTeams.map((entry, index) => ({
      ...entry,
      rank: index + 1,
    }));

    if (!teamId) {
      return { top, currentUser: null };
    }

    const currentTeam = await this.prisma.fantasyTeam.findFirst({
      where: {
        id: teamId,
        competitionId: comp.id,
      },
      select: {
        id: true,
        name: true,
        totalPoints: true,
        user: { select: { id: true, displayName: true } },
      },
    });

    if (!currentTeam) {
      return { top, currentUser: null };
    }

    const betterTeamsCount = await this.prisma.fantasyTeam.count({
      where: {
        competitionId: comp.id,
        OR: [
          { totalPoints: { gt: currentTeam.totalPoints } },
          {
            AND: [
              { totalPoints: currentTeam.totalPoints },
              { id: { lt: currentTeam.id } },
            ],
          },
        ],
      },
    });

    const currentUser = {
      ...currentTeam,
      rank: betterTeamsCount + 1,
    };

    return { top, currentUser };
  }

  async getGameweekPoints(teamId: string) {
    const team = await this.prisma.fantasyTeam.findUnique({
      where: { id: teamId },
    });

    if (!team) {
      throw new NotFoundException('Fantasy team not found');
    }

    return this.prisma.fantasyGameweek.findMany({
      where: { fantasyTeamId: teamId },
      orderBy: { round: 'asc' },
      select: {
        round: true,
        points: true,
      },
    });
  }

  async getAvailablePlayers(competition = 'kpl') {
    const comp = await this.prisma.competition.findUnique({
      where: { code: competition },
    });

    if (!comp) {
      throw new NotFoundException('Competition not found');
    }

    // Get all players from teams that participate in this competition
    const teamIds = await this.prisma.match
      .findMany({
        where: { competitionId: comp.id },
        select: { homeTeamId: true, awayTeamId: true },
      })
      .then((matches) => {
        const ids = new Set<string>();
        for (const m of matches) {
          ids.add(m.homeTeamId);
          ids.add(m.awayTeamId);
        }
        return Array.from(ids);
      });

    return this.prisma.player.findMany({
      where: { teamId: { in: teamIds } },
      select: {
        id: true,
        name: true,
        number: true,
        position: true,
        price: true,
        team: { select: { id: true, name: true, shortName: true } },
      },
      orderBy: [{ price: 'desc' }, { name: 'asc' }],
    });
  }

  /**
   * Compute per-player point breakdown for a fantasy team in a specific round.
   * This recomputes from match data (no extra DB table needed).
   */
  async getGameweekPlayerBreakdown(teamId: string, round: number) {
    const team = await this.prisma.fantasyTeam.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        competitionId: true,
        picks: {
          select: {
            playerId: true,
            position: true,
            isCaptain: true,
            isViceCaptain: true,
            player: {
              select: {
                id: true,
                name: true,
                position: true,
                team: { select: { id: true, shortName: true } },
              },
            },
          },
        },
      },
    });

    if (!team) {
      throw new NotFoundException('Fantasy team not found');
    }

    // Get matches for this round
    const matches = await this.prisma.match.findMany({
      where: {
        competitionId: team.competitionId,
        round,
        status: 'finished',
      },
      select: {
        id: true,
        homeTeamId: true,
        awayTeamId: true,
        homeScore: true,
        awayScore: true,
        events: {
          select: { playerId: true, assistPlayerId: true, type: true },
        },
        lineups: {
          select: {
            playerId: true,
            teamId: true,
            isStarter: true,
            position: true,
            player: { select: { position: true } },
          },
        },
      },
    });

    // Build per-player point map (same logic as ScoringService)
    const pointsMap = new Map<
      string,
      { points: number; breakdown: Record<string, number> }
    >();

    const getOrCreate = (playerId: string) => {
      if (!pointsMap.has(playerId)) {
        pointsMap.set(playerId, { points: 0, breakdown: {} });
      }
      return pointsMap.get(playerId)!;
    };

    for (const match of matches) {
      const homeClean = match.awayScore === 0;
      const awayClean = match.homeScore === 0;

      for (const lineup of match.lineups) {
        const pp = getOrCreate(lineup.playerId);
        const pos = lineup.position || lineup.player.position || 'MF';

        if (lineup.isStarter) {
          pp.points += 2;
          pp.breakdown['appearance'] = (pp.breakdown['appearance'] || 0) + 2;
        } else {
          const wasSubbedIn = match.events.some(
            (e) => e.type === 'substitution' && e.playerId === lineup.playerId,
          );
          if (wasSubbedIn) {
            pp.points += 1;
            pp.breakdown['appearance'] = (pp.breakdown['appearance'] || 0) + 1;
          }
        }

        const isHome = lineup.teamId === match.homeTeamId;
        const cleanSheet = isHome ? homeClean : awayClean;
        if (cleanSheet && lineup.isStarter) {
          if (pos === 'GK' || pos === 'DF') {
            pp.points += 4;
            pp.breakdown['cleanSheet'] = (pp.breakdown['cleanSheet'] || 0) + 4;
          } else if (pos === 'MF') {
            pp.points += 1;
            pp.breakdown['cleanSheet'] = (pp.breakdown['cleanSheet'] || 0) + 1;
          }
        }
      }

      for (const event of match.events) {
        if (event.type === 'goal') {
          const pp = getOrCreate(event.playerId);
          const lineup = match.lineups.find(
            (l) => l.playerId === event.playerId,
          );
          const pos = lineup?.position || lineup?.player.position || 'MF';
          const goalPts = GOAL_POINTS[pos] || 4;
          pp.points += goalPts;
          pp.breakdown['goals'] = (pp.breakdown['goals'] || 0) + goalPts;

          if (event.assistPlayerId) {
            const ap = getOrCreate(event.assistPlayerId);
            ap.points += 3;
            ap.breakdown['assists'] = (ap.breakdown['assists'] || 0) + 3;
          }
        }
        if (event.type === 'yellow_card') {
          const pp = getOrCreate(event.playerId);
          pp.points -= 1;
          pp.breakdown['yellowCards'] = (pp.breakdown['yellowCards'] || 0) - 1;
        }
        if (event.type === 'red_card') {
          const pp = getOrCreate(event.playerId);
          pp.points -= 3;
          pp.breakdown['redCards'] = (pp.breakdown['redCards'] || 0) - 3;
        }
      }
    }

    // Check captain/VC promotion — use lineup if available, else picks
    const gwLineup = await this.prisma.fantasyGameweekLineup.findMany({
      where: { fantasyTeamId: teamId, round },
      select: {
        playerId: true,
        position: true,
        isStarting: true,
        benchOrder: true,
        isCaptain: true,
        isViceCaptain: true,
        player: {
          select: {
            id: true,
            name: true,
            position: true,
            team: { select: { id: true, shortName: true } },
          },
        },
      },
      orderBy: [{ isStarting: 'desc' }, { benchOrder: 'asc' }],
    });

    const hasLineup = gwLineup.length > 0;

    const playerAppeared = (playerId: string): boolean => {
      const pp = pointsMap.get(playerId);
      return !!pp && (pp.breakdown['appearance'] ?? 0) > 0;
    };

    let activePlayers: Array<{
      playerId: string;
      position: string;
      isCaptain: boolean;
      isViceCaptain: boolean;
      isStarting: boolean;
      isAutoSub: boolean;
      player: {
        id: string;
        name: string;
        position: string | null;
        team: { id: string; shortName: string };
      };
    }>;

    if (hasLineup) {
      const starters = gwLineup.filter((l) => l.isStarting);
      const bench = gwLineup
        .filter((l) => !l.isStarting)
        .sort((a, b) => (a.benchOrder ?? 99) - (b.benchOrder ?? 99));

      type LineupEntry = typeof activePlayers extends Array<infer T> ? T : never;

      activePlayers = starters.map((s): LineupEntry => ({
        playerId: s.playerId,
        position: s.position,
        isCaptain: s.isCaptain,
        isViceCaptain: s.isViceCaptain,
        isStarting: true,
        isAutoSub: false,
        player: s.player,
      }));
      const benchResult: LineupEntry[] = bench.map((b) => ({
        playerId: b.playerId,
        position: b.position,
        isCaptain: b.isCaptain,
        isViceCaptain: b.isViceCaptain,
        isStarting: false,
        isAutoSub: false,
        player: b.player,
      }));

      const usedBenchIds = new Set<string>();

      for (let i = 0; i < activePlayers.length; i++) {
        const starter = activePlayers[i];
        if (!playerAppeared(starter.playerId)) {
          const sub = bench.find(
            (b) =>
              b.position === starter.position &&
              !usedBenchIds.has(b.playerId) &&
              playerAppeared(b.playerId),
          );
          if (sub) {
            activePlayers[i] = {
              playerId: sub.playerId,
              position: sub.position,
              isCaptain: false,
              isViceCaptain: false,
              isStarting: false,
              isAutoSub: true,
              player: sub.player,
            };
            usedBenchIds.add(sub.playerId);
            // Mark original starter as benched in result
            const benchIdx = benchResult.findIndex(
              (b) => b.playerId === sub.playerId,
            );
            if (benchIdx >= 0) {
              benchResult[benchIdx] = {
                playerId: starter.playerId,
                position: starter.position,
                isCaptain: starter.isCaptain,
                isViceCaptain: starter.isViceCaptain,
                isStarting: false,
                isAutoSub: false,
                player: starter.player,
              };
            }
          }
        }
      }

      // Combine: active 11 + remaining bench
      activePlayers = [...activePlayers, ...benchResult];
    } else {
      // Fallback: use squad picks (all 15 score)
      activePlayers = team.picks.map((pick) => ({
        playerId: pick.playerId,
        position: pick.position,
        isCaptain: pick.isCaptain,
        isViceCaptain: pick.isViceCaptain,
        isStarting: true,
        isAutoSub: false,
        player: pick.player,
      }));
    }

    const captainEntry = activePlayers.find((p) => p.isCaptain);
    const captainPlayed =
      captainEntry &&
      pointsMap.has(captainEntry.playerId) &&
      (pointsMap.get(captainEntry.playerId)!.breakdown['appearance'] ?? 0) > 0;

    // Build result
    const players = activePlayers.map((pick) => {
      const pp = pointsMap.get(pick.playerId);
      let rawPoints = pp?.points ?? 0;
      let multiplier = 1;

      // Bench players that were NOT auto-subbed in should score 0
      if (hasLineup && !pick.isStarting && !pick.isAutoSub) {
        rawPoints = 0;
      }

      if (pick.isCaptain && captainPlayed) {
        multiplier = 2;
      } else if (pick.isViceCaptain && !captainPlayed) {
        multiplier = 2;
      }

      return {
        playerId: pick.playerId,
        playerName: pick.player.name,
        position: pick.position,
        teamShortName: pick.player.team.shortName,
        isCaptain: pick.isCaptain,
        isViceCaptain: pick.isViceCaptain,
        isStarting: pick.isStarting,
        isAutoSub: pick.isAutoSub,
        rawPoints,
        multiplier,
        totalPoints: rawPoints * multiplier,
        breakdown: (hasLineup && !pick.isStarting && !pick.isAutoSub)
          ? {}
          : (pp?.breakdown ?? {}),
      };
    });

    const gameweekTotal = players.reduce((s, p) => s + p.totalPoints, 0);

    return { round, gameweekTotal, players };
  }

  // ═══════════════════════════════════════════════════════════════
  //  GAMEWEEK LINEUP (Starting 11 + Substitutes)
  // ═══════════════════════════════════════════════════════════════

  async getLineup(teamId: string, round: number) {
    const team = await this.prisma.fantasyTeam.findUnique({
      where: { id: teamId },
      select: { id: true },
    });

    if (!team) {
      throw new NotFoundException('Fantasy team not found');
    }

    const lineup = await this.prisma.fantasyGameweekLineup.findMany({
      where: { fantasyTeamId: teamId, round },
      select: {
        playerId: true,
        position: true,
        isStarting: true,
        benchOrder: true,
        isCaptain: true,
        isViceCaptain: true,
        player: {
          select: {
            id: true,
            name: true,
            number: true,
            position: true,
            price: true,
            team: { select: { id: true, name: true, shortName: true } },
          },
        },
      },
      orderBy: [{ isStarting: 'desc' }, { benchOrder: 'asc' }, { position: 'asc' }],
    });

    return { round, players: lineup };
  }

  async updateLineup(
    userId: string,
    teamId: string,
    round: number,
    dto: UpdateLineupDto,
  ) {
    // Verify ownership
    const team = await this.prisma.fantasyTeam.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        userId: true,
        competitionId: true,
        picks: { select: { playerId: true, position: true } },
      },
    });

    if (!team) {
      throw new NotFoundException('Fantasy team not found');
    }

    if (team.userId !== userId) {
      throw new ForbiddenException('This is not your team');
    }

    // Lineup can only be set for the current real matchweek
    const currentMatchweek = await this.prisma.match.findFirst({
      where: {
        competitionId: team.competitionId,
        status: { in: ['live', 'scheduled'] },
      },
      orderBy: { round: 'asc' },
      select: { round: true },
    });

    if (!currentMatchweek) {
      throw new BadRequestException('No active matchweek available for lineup changes');
    }

    if (round !== currentMatchweek.round) {
      throw new BadRequestException(
        `Lineup can only be set for current matchweek (round ${currentMatchweek.round})`,
      );
    }

    // Block changes while round is live
    const liveMatch = await this.prisma.match.findFirst({
      where: { competitionId: team.competitionId, round, status: 'live' },
    });

    if (liveMatch) {
      throw new BadRequestException(
        'Lineup changes are locked while matches are in progress',
      );
    }

    // Block changes if round is already finished
    const finishedCount = await this.prisma.match.count({
      where: { competitionId: team.competitionId, round, status: 'finished' },
    });
    const totalRoundMatches = await this.prisma.match.count({
      where: { competitionId: team.competitionId, round },
    });
    if (totalRoundMatches > 0 && finishedCount === totalRoundMatches) {
      throw new BadRequestException(
        'Cannot change lineup for a finished round',
      );
    }

    // Validate: all players must be in the squad
    const squadPlayerIds = new Set(team.picks.map((p) => p.playerId));
    for (const entry of dto.players) {
      if (!squadPlayerIds.has(entry.playerId)) {
        throw new BadRequestException(
          `Player ${entry.playerId} is not in your squad`,
        );
      }
    }

    // Must be exactly 15 players
    if (dto.players.length !== SQUAD_SIZE) {
      throw new BadRequestException(
        `Lineup must include all ${SQUAD_SIZE} squad players`,
      );
    }

    // Validate unique players
    const uniqueIds = new Set(dto.players.map((p) => p.playerId));
    if (uniqueIds.size !== dto.players.length) {
      throw new BadRequestException('Duplicate players in lineup');
    }

    const starters = dto.players.filter((p) => p.isStarting);
    const bench = dto.players.filter((p) => !p.isStarting);

    if (starters.length !== STARTING_SIZE) {
      throw new BadRequestException(
        `Must have exactly ${STARTING_SIZE} starting players`,
      );
    }
    if (bench.length !== BENCH_SIZE) {
      throw new BadRequestException(
        `Must have exactly ${BENCH_SIZE} bench players`,
      );
    }

    // Starting XI must be exactly 4-4-2 (plus 1 GK)
    const startingGK = starters.filter((p) => p.position === 'GK').length;
    const startingDF = starters.filter((p) => p.position === 'DF').length;
    const startingMF = starters.filter((p) => p.position === 'MF').length;
    const startingFW = starters.filter((p) => p.position === 'FW').length;
    if (startingGK !== FIXED_FORMATION.GK) {
      throw new BadRequestException('Starting XI must be 4-4-2 (1 goalkeeper)');
    }
    if (startingDF !== FIXED_FORMATION.DF) {
      throw new BadRequestException('Starting XI must be 4-4-2 (4 defenders)');
    }
    if (startingMF !== FIXED_FORMATION.MF) {
      throw new BadRequestException('Starting XI must be 4-4-2 (4 midfielders)');
    }
    if (startingFW !== FIXED_FORMATION.FW) {
      throw new BadRequestException('Starting XI must be 4-4-2 (2 forwards)');
    }

    // Validate bench order: must be 1-4, unique
    const benchOrders = bench.map((p) => p.benchOrder);
    if (benchOrders.some((o) => o == null || o < 1 || o > 4)) {
      throw new BadRequestException('Bench players must have benchOrder 1-4');
    }
    if (new Set(benchOrders).size !== BENCH_SIZE) {
      throw new BadRequestException('Bench order must be unique (1-4)');
    }

    // Validate captain & vice-captain (must be in starting 11)
    const captains = dto.players.filter((p) => p.isCaptain);
    const viceCaptains = dto.players.filter((p) => p.isViceCaptain);
    if (captains.length !== 1) {
      throw new BadRequestException('Must select exactly one captain');
    }
    if (viceCaptains.length !== 1) {
      throw new BadRequestException('Must select exactly one vice-captain');
    }
    if (captains[0].playerId === viceCaptains[0].playerId) {
      throw new BadRequestException(
        'Captain and vice-captain must be different players',
      );
    }
    if (!captains[0].isStarting) {
      throw new BadRequestException('Captain must be in the starting 11');
    }

    // All validations passed — replace lineup in a transaction
    await this.prisma.$transaction(async (tx) => {
      await tx.fantasyGameweekLineup.deleteMany({
        where: { fantasyTeamId: teamId, round },
      });

      await tx.fantasyGameweekLineup.createMany({
        data: dto.players.map((entry) => ({
          fantasyTeamId: teamId,
          round,
          playerId: entry.playerId,
          position: entry.position,
          isStarting: entry.isStarting,
          benchOrder: entry.isStarting ? null : entry.benchOrder,
          isCaptain: entry.isCaptain ?? false,
          isViceCaptain: entry.isViceCaptain ?? false,
        })),
      });
    });

    return this.getLineup(teamId, round);
  }

  /**
   * Get the next upcoming round number for a competition.
   */
  async getNextRound(competition = 'kpl') {
    const comp = await this.prisma.competition.findUnique({
      where: { code: competition },
    });

    if (!comp) {
      throw new NotFoundException('Competition not found');
    }

    // Current real matchweek: first round that still has live/scheduled matches
    const nextMatch = await this.prisma.match.findFirst({
      where: {
        competitionId: comp.id,
        status: { in: ['live', 'scheduled'] },
      },
      orderBy: { round: 'asc' },
      select: { round: true },
    });

    if (!nextMatch) {
      // If no scheduled matches, return the max round + 1
      const lastMatch = await this.prisma.match.findFirst({
        where: { competitionId: comp.id },
        orderBy: { round: 'desc' },
        select: { round: true },
      });
      return { round: (lastMatch?.round ?? 0) + 1 };
    }

    return { round: nextMatch.round };
  }
}
