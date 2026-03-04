import { Injectable, inject } from '@angular/core';
import {
  Observable,
  catchError,
  finalize,
  of,
  shareReplay,
  tap,
  throwError,
} from 'rxjs';
import { ApiClient } from './api-client.service';
import {
  FantasyTeam,
  FantasyPlayer,
  LeaderboardEntry,
  LeaderboardResponse,
  GameweekPoints,
  GameweekDetail,
  GameweekLineup,
  NextRound,
} from '../interfaces/api.interfaces';

@Injectable({
  providedIn: 'root',
})
export class FantasyService {
  private readonly api = inject(ApiClient);
  private readonly cache = new Map<string, Observable<unknown>>();
  private readonly myTeamCache = new Map<string, { value: FantasyTeam | null; expiresAt: number }>();
  private readonly myTeamInFlight = new Map<string, Observable<FantasyTeam | null>>();
  private readonly myTeamTtlMs = 15_000;
  private authCacheKey: string | null = null;

  getMyTeam(competition = 'kpl'): Observable<FantasyTeam | null> {
    this.resetMyTeamCacheIfAuthChanged();

    const now = Date.now();
    const cached = this.myTeamCache.get(competition);
    if (cached && cached.expiresAt > now) {
      return of(cached.value);
    }

    const inFlight = this.myTeamInFlight.get(competition);
    if (inFlight) {
      return inFlight;
    }

    const request$ = this.api
      .get<FantasyTeam | null>(`/fantasy/my-team?competition=${competition}`, true)
      .pipe(
        tap((team) => {
          this.myTeamCache.set(competition, {
            value: team,
            expiresAt: Date.now() + this.myTeamTtlMs,
          });
        }),
        finalize(() => {
          this.myTeamInFlight.delete(competition);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );

    this.myTeamInFlight.set(competition, request$);
    return request$;
  }

  getTeamById(id: string): Observable<FantasyTeam> {
    const endpoint = `/fantasy/teams/${id}`;
    return this.getCached(endpoint, () =>
      this.api.get<FantasyTeam>(endpoint),
    );
  }

  createTeam(name: string, competition = 'kpl'): Observable<FantasyTeam> {
    this.clearCache();
    return this.api.post<FantasyTeam>(
      '/fantasy/teams',
      { name, competition },
      true,
    ).pipe(
      tap((team) => {
        this.seedMyTeamCache(competition, team);
      }),
    );
  }

  updatePicks(
    teamId: string,
    picks: Array<{
      playerId: string;
      position: string;
      isCaptain?: boolean;
      isViceCaptain?: boolean;
    }>,
  ): Observable<FantasyTeam> {
    this.clearCache();
    return this.api.put<FantasyTeam>(
      `/fantasy/teams/${teamId}/picks`,
      { picks },
      true,
    ).pipe(
      tap((team) => {
        this.seedMyTeamCache(team.competition.code, team);
      }),
    );
  }

  getAvailablePlayers(competition = 'kpl'): Observable<FantasyPlayer[]> {
    const endpoint = `/fantasy/players?competition=${competition}`;
    return this.getCached(endpoint, () =>
      this.api.get<FantasyPlayer[]>(endpoint),
    );
  }

  getLeaderboard(competition = 'kpl', teamId?: string): Observable<LeaderboardResponse> {
    const endpoint = teamId
      ? `/fantasy/leaderboard?competition=${competition}&teamId=${teamId}`
      : `/fantasy/leaderboard?competition=${competition}`;
    return this.getCached(endpoint, () =>
      this.api.get<LeaderboardResponse>(endpoint),
    );
  }

  getGameweekPoints(teamId: string): Observable<GameweekPoints[]> {
    const endpoint = `/fantasy/teams/${teamId}/gameweeks`;
    return this.getCached(endpoint, () =>
      this.api.get<GameweekPoints[]>(endpoint),
    );
  }

  getGameweekPlayerBreakdown(teamId: string, round: number): Observable<GameweekDetail> {
    const endpoint = `/fantasy/teams/${teamId}/gameweeks/${round}/players`;
    return this.getCached(endpoint, () =>
      this.api.get<GameweekDetail>(endpoint),
    );
  }

  getLineup(teamId: string, round: number): Observable<GameweekLineup> {
    const endpoint = `/fantasy/teams/${teamId}/gameweeks/${round}/lineup`;
    return this.api.get<GameweekLineup>(endpoint, true);
  }

  updateLineup(
    teamId: string,
    round: number,
    players: Array<{
      playerId: string;
      position: string;
      isStarting: boolean;
      benchOrder?: number;
      isCaptain?: boolean;
      isViceCaptain?: boolean;
    }>,
  ): Observable<GameweekLineup> {
    this.clearCache();
    return this.api.put<GameweekLineup>(
      `/fantasy/teams/${teamId}/gameweeks/${round}/lineup`,
      { players },
      true,
    );
  }

  getNextRound(competition = 'kpl'): Observable<NextRound> {
    const endpoint = `/fantasy/next-round?competition=${competition}`;
    return this.getCached(endpoint, () =>
      this.api.get<NextRound>(endpoint),
    );
  }

  clearCache() {
    this.cache.clear();
    this.myTeamCache.clear();
    this.myTeamInFlight.clear();
  }

  private getCached<T>(key: string, request: () => Observable<T>): Observable<T> {
    const cached = this.cache.get(key) as Observable<T> | undefined;
    if (cached) return cached;

    const shared$ = request().pipe(
      shareReplay({ bufferSize: 1, refCount: false }),
      catchError((error) => {
        this.cache.delete(key);
        return throwError(() => error);
      }),
    );

    this.cache.set(key, shared$ as Observable<unknown>);
    return shared$;
  }

  private resetMyTeamCacheIfAuthChanged() {
    const nextAuthKey = this.getAuthCacheKey();
    if (this.authCacheKey === nextAuthKey) {
      return;
    }

    this.authCacheKey = nextAuthKey;
    this.myTeamCache.clear();
    this.myTeamInFlight.clear();
  }

  private seedMyTeamCache(competition: string, team: FantasyTeam) {
    this.myTeamCache.set(competition, {
      value: team,
      expiresAt: Date.now() + this.myTeamTtlMs,
    });
  }

  private getAuthCacheKey(): string {
    return localStorage.getItem('access_token') ?? 'anonymous';
  }
}
