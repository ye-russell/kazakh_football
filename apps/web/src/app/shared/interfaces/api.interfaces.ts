/**
 * Team basic information
 * Used in matches and standings responses
 */
export interface TeamBasic {
  id: string;
  name: string;
  shortName: string;
}

/**
 * Full team information
 * Returned from GET /teams and GET /teams/:id
 */
export interface Team extends TeamBasic {
  city?: string;
  logoUrl?: string;
}

/**
 * Competition information
 * Part of GET /league response
 */
export interface Competition {
  code: string;
  name: string;
  season: number;
  currentRound?: number | null;
  maxRound?: number | null;
}

/**
 * League response from GET /league
 */
export interface LeagueInfo {
  appName: string;
  season: number;
  competitions: Competition[];
}

/**
 * Match response from GET /matches and GET /matches/:id
 */
export interface Match {
  id: string;
  competitionId?: string;
  round: number;
  kickoffAt: string;
  status: 'scheduled' | 'live' | 'finished';
  competition?: {
    code: string;
  };
  homeTeam: TeamBasic;
  awayTeam: TeamBasic;
  homeScore?: number | null;
  awayScore?: number | null;
  events?: MatchEvent[];
  lineups?: MatchLineup[];
}

export type MatchEventType = 'goal' | 'yellow_card' | 'red_card' | 'substitution';

export interface MatchEvent {
  id: string;
  minute: number;
  extraMinute?: number | null;
  type: MatchEventType;
  player: {
    id: string;
    name: string;
    number?: number | null;
  };
  assistPlayer?: {
    id: string;
    name: string;
    number?: number | null;
  } | null;
  subInPlayer?: {
    id: string;
    name: string;
    number?: number | null;
  } | null;
  subOutPlayer?: {
    id: string;
    name: string;
    number?: number | null;
  } | null;
  team: TeamBasic;
}

export interface MatchLineup {
  id: string;
  isStarter: boolean;
  position?: string | null;
  team: TeamBasic;
  player: {
    id: string;
    name: string;
    number?: number | null;
  };
}

/**
 * Standing row from GET /standings
 * Computed by backend from finished matches
 */
export interface Standing {
  team: TeamBasic;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
}

/**
 * Individual player statistic entry (scorer, assist, card)
 * Part of LeagueStats response
 */
export interface PlayerStat {
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  teamShortName: string;
  count: number;
}

/**
 * Full league statistics from GET /stats
 */
export interface LeagueStats {
  competition: string;
  season: number;
  topScorers: PlayerStat[];
  topAssists: PlayerStat[];
  mostYellowCards: PlayerStat[];
  mostRedCards: PlayerStat[];
  cleanSheets: PlayerStat[];
}

// ═══════════════════════════════════════════════════════════════
//  AUTH & FANTASY
// ═══════════════════════════════════════════════════════════════

export interface AuthResponse {
  accessToken: string;
  user: {
    id: string;
    email: string;
    displayName: string;
  };
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface FantasyPlayer {
  id: string;
  name: string;
  number?: number | null;
  position?: string | null;
  price: number;
  team: TeamBasic;
}

export interface FantasyPick {
  id: string;
  isCaptain: boolean;
  isViceCaptain: boolean;
  position: 'GK' | 'DF' | 'MF' | 'FW';
  player: FantasyPlayer;
}

export interface FantasyTeam {
  id: string;
  name: string;
  budget: number;
  totalPoints: number;
  competition: {
    code: string;
    name: string;
    season: number;
  };
  picks: FantasyPick[];
  user?: {
    id: string;
    displayName: string;
  };
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  totalPoints: number;
  rank: number;
  user: {
    id: string;
    displayName: string;
  };
}

export interface LeaderboardResponse {
  top: LeaderboardEntry[];
  currentUser: LeaderboardEntry | null;
}

export interface GameweekPoints {
  round: number;
  points: number;
}

export interface GameweekPlayerBreakdown {
  playerId: string;
  playerName: string;
  position: string;
  teamShortName: string;
  isCaptain: boolean;
  isViceCaptain: boolean;
  isStarting: boolean;
  isAutoSub: boolean;
  rawPoints: number;
  multiplier: number;
  totalPoints: number;
  breakdown: Record<string, number>;
}

export interface GameweekDetail {
  round: number;
  gameweekTotal: number;
  players: GameweekPlayerBreakdown[];
}

// ═══════════════════════════════════════════════════════════════
//  GAMEWEEK LINEUP
// ═══════════════════════════════════════════════════════════════

export interface LineupPlayer {
  playerId: string;
  position: 'GK' | 'DF' | 'MF' | 'FW';
  isStarting: boolean;
  benchOrder: number | null;
  isCaptain: boolean;
  isViceCaptain: boolean;
  player: FantasyPlayer;
}

export interface GameweekLineup {
  round: number;
  players: LineupPlayer[];
}

export interface NextRound {
  round: number;
}
