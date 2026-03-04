import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { TranslateModule, TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '../../shared/services/auth.service';
import { FantasyService } from '../../shared/services/fantasy.service';
import {
  FantasyTeam,
  LeaderboardEntry,
  FantasyPick,
  LineupPlayer,
} from '../../shared/interfaces/api.interfaces';
import { FormsModule } from '@angular/forms';

interface LeaderboardDisplayRow extends LeaderboardEntry {
  displayRank: number;
  isCurrentUserOutsideTop: boolean;
}

@Component({
  selector: 'app-fantasy-home',
  templateUrl: './fantasy-home.html',
  styleUrl: './fantasy-home.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, TranslateModule, TranslatePipe, FormsModule],
})
export class FantasyHome implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly fantasyService = inject(FantasyService);
  private readonly router = inject(Router);

  protected readonly isLoggedIn = this.auth.isLoggedIn;
  protected readonly user = this.auth.user;

  protected readonly myTeam = signal<FantasyTeam | null>(null);
  protected readonly leaderboardTop = signal<LeaderboardEntry[]>([]);
  protected readonly leaderboardCurrentUser = signal<LeaderboardEntry | null>(null);
  protected readonly currentRound = signal<number | null>(null);
  protected readonly currentLineup = signal<LineupPlayer[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  // Create team form
  protected readonly showCreateForm = signal(false);
  protected teamName = '';
  protected readonly creating = signal(false);

  protected readonly squadSummary = computed(() => {
    const team = this.myTeam();
    if (!team || !(team.picks?.length ?? 0)) return null;

    const positions: Record<string, number> = { GK: 0, DF: 0, MF: 0, FW: 0 };
    for (const pick of team.picks ?? []) {
      positions[pick.position]++;
    }
    return positions;
  });

  protected readonly starters = computed(() =>
    this.currentLineup()
      .filter((p) => p.isStarting)
      .sort((a, b) => {
        const posOrder: Record<string, number> = { GK: 0, DF: 1, MF: 2, FW: 3 };
        return (posOrder[a.position] ?? 9) - (posOrder[b.position] ?? 9);
      }),
  );

  protected readonly bench = computed(() =>
    this.currentLineup()
      .filter((p) => !p.isStarting)
      .sort((a, b) => (a.benchOrder ?? 99) - (b.benchOrder ?? 99)),
  );

  protected readonly leaderboardRows = computed<LeaderboardDisplayRow[]>(() => {
    const top = this.leaderboardTop();
    const currentUser = this.leaderboardCurrentUser();

    const topRows = top.map((entry, index) => ({
      ...entry,
      displayRank: index + 1,
      isCurrentUserOutsideTop: false,
    }));

    if (!currentUser) {
      return topRows;
    }

    const isInTop = top.some((entry) => entry.id === currentUser.id);
    if (isInTop) {
      return topRows;
    }

    return [
      ...topRows,
      {
        ...currentUser,
        displayRank: 21,
        isCurrentUserOutsideTop: true,
      },
    ];
  });

  ngOnInit() {
    this.loadData();
  }

  private loadData() {
    this.loading.set(true);

    if (this.isLoggedIn()) {
      this.fantasyService.getMyTeam().subscribe({
        next: (team) => {
          const normalized = team ? this.normalizeTeam(team) : null;
          this.myTeam.set(normalized);

          this.loadLeaderboard(normalized?.id);

          if (!normalized || normalized.picks.length === 0) {
            this.currentRound.set(null);
            this.currentLineup.set([]);
            this.loading.set(false);
            return;
          }

          this.fantasyService.getNextRound().subscribe({
            next: ({ round }) => {
              this.currentRound.set(round);
              this.fantasyService.getLineup(normalized.id, round).subscribe({
                next: (lineup) => {
                  this.currentLineup.set(
                    lineup.players.length > 0
                      ? lineup.players
                      : this.buildDefaultLineup(normalized.picks),
                  );
                  this.loading.set(false);
                },
                error: () => {
                  this.currentLineup.set(this.buildDefaultLineup(normalized.picks));
                  this.loading.set(false);
                },
              });
            },
            error: () => {
              this.currentRound.set(null);
              this.currentLineup.set(this.buildDefaultLineup(normalized.picks));
              this.loading.set(false);
            },
          });
        },
        error: () => {
          this.loadLeaderboard();
          this.loading.set(false);
        },
      });
    } else {
      this.loadLeaderboard();
      this.loading.set(false);
    }
  }

  private loadLeaderboard(teamId?: string) {
    this.fantasyService.getLeaderboard('kpl', teamId).subscribe({
      next: (data) => {
        this.leaderboardTop.set(data.top);
        this.leaderboardCurrentUser.set(data.currentUser);
      },
      error: () => {
        this.leaderboardTop.set([]);
        this.leaderboardCurrentUser.set(null);
      },
    });
  }

  goToLogin() {
    this.router.navigate(['/auth']);
  }

  createTeam() {
    if (!this.teamName.trim()) return;
    this.creating.set(true);

    this.fantasyService.createTeam(this.teamName.trim()).subscribe({
      next: (team) => {
        this.myTeam.set(this.normalizeTeam(team as FantasyTeam));
        this.showCreateForm.set(false);
        this.creating.set(false);
        this.teamName = '';
      },
      error: (err) => {
        this.creating.set(false);
        this.error.set(err?.error?.message || 'Failed to create team');
      },
    });
  }

  logout() {
    this.auth.logout();
    this.myTeam.set(null);
  }

  private normalizeTeam(team: FantasyTeam): FantasyTeam {
    return {
      ...team,
      picks: team.picks ?? [],
    };
  }

  private buildDefaultLineup(picks: FantasyPick[]): LineupPlayer[] {
    const byPos: Record<'GK' | 'DF' | 'MF' | 'FW', FantasyPick[]> = {
      GK: [],
      DF: [],
      MF: [],
      FW: [],
    };

    for (const pick of picks) {
      byPos[pick.position].push(pick);
    }

    const starters = new Set<string>();

    if (byPos.GK[0]) starters.add(byPos.GK[0].player.id);
    byPos.DF.slice(0, 4).forEach((p) => starters.add(p.player.id));
    byPos.MF.slice(0, 4).forEach((p) => starters.add(p.player.id));
    byPos.FW.slice(0, 2).forEach((p) => starters.add(p.player.id));

    if (starters.size < 11) {
      for (const pick of picks) {
        if (starters.size >= 11) break;
        if (!starters.has(pick.player.id)) {
          starters.add(pick.player.id);
        }
      }
    }

    const benchPicks = picks.filter((p) => !starters.has(p.player.id));
    const benchOrderMap = new Map<string, number>();
    benchPicks.forEach((pick, index) => benchOrderMap.set(pick.player.id, index + 1));

    return picks.map((pick) => ({
      playerId: pick.player.id,
      position: pick.position,
      isStarting: starters.has(pick.player.id),
      benchOrder: starters.has(pick.player.id)
        ? null
        : (benchOrderMap.get(pick.player.id) ?? null),
      isCaptain: pick.isCaptain,
      isViceCaptain: pick.isViceCaptain,
      player: pick.player,
    }));
  }
}
