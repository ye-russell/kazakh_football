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
import { FantasyTeam } from '../../shared/interfaces/api.interfaces';

interface LineupDraft {
  playerId: string;
  position: 'GK' | 'DF' | 'MF' | 'FW';
  isStarting: boolean;
  benchOrder: number | null;
  isCaptain: boolean;
  isViceCaptain: boolean;
  playerName: string;
  teamShortName: string;
  price: number;
}

const STARTING_SIZE = 11;
const BENCH_SIZE = 4;
const FIXED_FORMATION: Record<'GK' | 'DF' | 'MF' | 'FW', number> = {
  GK: 1,
  DF: 4,
  MF: 4,
  FW: 2,
};

@Component({
  selector: 'app-fantasy-lineup',
  templateUrl: './fantasy-lineup.html',
  styleUrl: './fantasy-lineup.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterLink, TranslateModule, TranslatePipe],
})
export class FantasyLineup implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly fantasyService = inject(FantasyService);
  private readonly router = inject(Router);

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly success = signal<string | null>(null);

  protected readonly myTeam = signal<FantasyTeam | null>(null);
  protected readonly round = signal(1);
  protected readonly lineup = signal<LineupDraft[]>([]);
  protected readonly selectedStarterId = signal<string | null>(null);
  protected readonly selectedBenchId = signal<string | null>(null);

  protected readonly starters = computed(() =>
    this.lineup()
      .filter((p) => p.isStarting)
      .sort((a, b) => {
        const posOrder: Record<string, number> = { GK: 0, DF: 1, MF: 2, FW: 3 };
        return (posOrder[a.position] ?? 9) - (posOrder[b.position] ?? 9);
      }),
  );

  protected readonly bench = computed(() =>
    this.lineup()
      .filter((p) => !p.isStarting)
      .sort((a, b) => (a.benchOrder ?? 99) - (b.benchOrder ?? 99)),
  );

  protected readonly startingCounts = computed(() => {
    const counts: Record<string, number> = { GK: 0, DF: 0, MF: 0, FW: 0 };
    for (const p of this.starters()) {
      counts[p.position]++;
    }
    return counts;
  });

  protected readonly formation = computed(() => {
    const c = this.startingCounts();
    return `${c['DF']}-${c['MF']}-${c['FW']}`;
  });

  protected readonly hasCaptain = computed(() =>
    this.lineup().some((p) => p.isCaptain),
  );

  protected readonly hasViceCaptain = computed(() =>
    this.lineup().some((p) => p.isViceCaptain),
  );

  protected readonly canSave = computed(() => {
    const s = this.starters();
    const b = this.bench();
    if (s.length !== STARTING_SIZE || b.length !== BENCH_SIZE) return false;
    if (!this.hasCaptain() || !this.hasViceCaptain()) return false;
    if (s.filter((p) => p.position === 'GK').length !== FIXED_FORMATION.GK) return false;
    if (s.filter((p) => p.position === 'DF').length !== FIXED_FORMATION.DF) return false;
    if (s.filter((p) => p.position === 'MF').length !== FIXED_FORMATION.MF) return false;
    if (s.filter((p) => p.position === 'FW').length !== FIXED_FORMATION.FW) return false;
    return true;
  });

  protected readonly canSwapSelection = computed(() => {
    const starterId = this.selectedStarterId();
    const benchId = this.selectedBenchId();
    if (!starterId || !benchId) return false;

    const starter = this.lineup().find((p) => p.playerId === starterId);
    const bench = this.lineup().find((p) => p.playerId === benchId);
    if (!starter || !bench) return false;

    return starter.position === bench.position;
  });

  ngOnInit() {
    if (!this.auth.isLoggedIn()) {
      this.router.navigate(['/auth']);
      return;
    }

    this.loading.set(true);

    this.fantasyService.getMyTeam().subscribe({
      next: (team) => {
        if (!team || team.picks.length === 0) {
          this.router.navigate(['/fantasy']);
          return;
        }
        this.myTeam.set(team);

        // Get next round
        this.fantasyService.getNextRound().subscribe({
          next: ({ round }) => {
            this.round.set(round);
            this.loadLineup(team, round);
          },
          error: () => {
            this.round.set(1);
            this.loadLineup(team, 1);
          },
        });
      },
      error: () => {
        this.router.navigate(['/fantasy']);
      },
    });
  }

  private loadLineup(team: FantasyTeam, round: number) {
    this.fantasyService.getLineup(team.id, round).subscribe({
      next: (lineupData) => {
        if (lineupData.players.length > 0) {
          // Use saved lineup
          this.lineup.set(
            lineupData.players.map((p) => ({
              playerId: p.playerId,
              position: p.position,
              isStarting: p.isStarting,
              benchOrder: p.benchOrder,
              isCaptain: p.isCaptain,
              isViceCaptain: p.isViceCaptain,
              playerName: p.player.name,
              teamShortName: p.player.team.shortName,
              price: p.player.price,
            })),
          );
        } else {
          // Initialize from squad picks with default starting 11
          this.initializeFromSquad(team);
        }
        this.loading.set(false);
      },
      error: () => {
        // No lineup yet — initialize from squad
        this.initializeFromSquad(team);
        this.loading.set(false);
      },
    });
  }

  private initializeFromSquad(team: FantasyTeam) {
    // Default: first GK starts, all DF start, fill MF/FW to reach 11
    const picks = team.picks.map((p) => ({
      playerId: p.player.id,
      position: p.position,
      isCaptain: p.isCaptain,
      isViceCaptain: p.isViceCaptain,
      playerName: p.player.name,
      teamShortName: p.player.team.shortName,
      price: p.player.price,
    }));

    const byPos: Record<string, typeof picks> = { GK: [], DF: [], MF: [], FW: [] };
    for (const p of picks) {
      byPos[p.position]?.push(p);
    }

    // Start: 1 GK, up to 4 DF, up to 4 MF, up to 3 FW = 11
    const starters: LineupDraft[] = [];
    const bench: LineupDraft[] = [];

    // GK: 1 start, 1 bench
    for (let i = 0; i < byPos['GK'].length; i++) {
      const p = byPos['GK'][i];
      if (i === 0) {
        starters.push({ ...p, isStarting: true, benchOrder: null });
      } else {
        bench.push({ ...p, isStarting: false, benchOrder: null });
      }
    }

    // DF: first 4 start, rest bench
    for (let i = 0; i < byPos['DF'].length; i++) {
      const p = byPos['DF'][i];
      if (i < 4 && starters.length < STARTING_SIZE) {
        starters.push({ ...p, isStarting: true, benchOrder: null });
      } else {
        bench.push({ ...p, isStarting: false, benchOrder: null });
      }
    }

    // MF: first 4 start
    for (let i = 0; i < byPos['MF'].length; i++) {
      const p = byPos['MF'][i];
      if (i < 4 && starters.length < STARTING_SIZE) {
        starters.push({ ...p, isStarting: true, benchOrder: null });
      } else {
        bench.push({ ...p, isStarting: false, benchOrder: null });
      }
    }

    // FW: fill remaining
    for (let i = 0; i < byPos['FW'].length; i++) {
      const p = byPos['FW'][i];
      if (starters.length < STARTING_SIZE) {
        starters.push({ ...p, isStarting: true, benchOrder: null });
      } else {
        bench.push({ ...p, isStarting: false, benchOrder: null });
      }
    }

    // Assign bench order
    bench.forEach((p, i) => {
      p.benchOrder = i + 1;
    });

    this.lineup.set([...starters, ...bench]);
  }

  moveToStarters(playerId: string) {
    const current = this.lineup();
    const player = current.find((p) => p.playerId === playerId);
    if (!player || player.isStarting) return;

    const starterCount = current.filter((p) => p.isStarting).length;
    if (starterCount >= STARTING_SIZE) {
      this.error.set('Starting 11 is full. Remove a starter first.');
      return;
    }

    // Check fixed 4-4-2 constraints for starting
    const startingOfPos = current.filter(
      (p) => p.isStarting && p.position === player.position,
    ).length;
    const maxForPosition = FIXED_FORMATION[player.position];
    if (startingOfPos >= maxForPosition) {
      this.error.set(`Only ${maxForPosition} ${player.position} can start in 4-4-2`);
      return;
    }

    this.error.set(null);
    this.lineup.update((list) => {
      const updated = list.map((p) => {
        if (p.playerId === playerId) {
          return { ...p, isStarting: true, benchOrder: null };
        }
        return p;
      });
      // Reassign bench order
      return this.reassignBenchOrder(updated);
    });
  }

  moveToBench(playerId: string) {
    const current = this.lineup();
    const player = current.find((p) => p.playerId === playerId);
    if (!player || !player.isStarting) return;

    const benchCount = current.filter((p) => !p.isStarting).length;
    if (benchCount >= BENCH_SIZE) {
      this.error.set('Bench is full. Move a bench player to starters first.');
      return;
    }

    // Unset captain/vc if moving to bench
    this.error.set(null);
    this.lineup.update((list) => {
      const updated = list.map((p) => {
        if (p.playerId === playerId) {
          return {
            ...p,
            isStarting: false,
            benchOrder: null,
            isCaptain: false,
            isViceCaptain: false,
          };
        }
        return p;
      });
      return this.reassignBenchOrder(updated);
    });
  }

  swapPlayers(starterId: string, benchId: string) {
    const current = this.lineup();
    const starter = current.find((p) => p.playerId === starterId);
    const benchPlayer = current.find((p) => p.playerId === benchId);
    if (!starter || !benchPlayer) return;

    this.error.set(null);
    this.lineup.update((list) => {
      const updated = list.map((p) => {
        if (p.playerId === starterId) {
          return {
            ...p,
            isStarting: false,
            benchOrder: benchPlayer.benchOrder,
            isCaptain: false,
            isViceCaptain: false,
          };
        }
        if (p.playerId === benchId) {
          return { ...p, isStarting: true, benchOrder: null };
        }
        return p;
      });
      return this.reassignBenchOrder(updated);
    });
    this.selectedStarterId.set(null);
    this.selectedBenchId.set(null);
  }

  onStarterRowClick(playerId: string) {
    const next = this.selectedStarterId() === playerId ? null : playerId;
    this.selectedStarterId.set(next);

    const benchId = this.selectedBenchId();
    if (!next || !benchId) return;

    const starter = this.lineup().find((p) => p.playerId === next);
    const bench = this.lineup().find((p) => p.playerId === benchId);
    if (!starter || !bench) return;

    if (starter.position !== bench.position) {
      this.error.set('Swap only works for same positions');
      return;
    }

    this.swapPlayers(next, benchId);
  }

  onBenchRowClick(playerId: string) {
    const next = this.selectedBenchId() === playerId ? null : playerId;
    this.selectedBenchId.set(next);

    const starterId = this.selectedStarterId();
    if (!next || !starterId) return;

    const starter = this.lineup().find((p) => p.playerId === starterId);
    const bench = this.lineup().find((p) => p.playerId === next);
    if (!starter || !bench) return;

    if (starter.position !== bench.position) {
      this.error.set('Swap only works for same positions');
      return;
    }

    this.swapPlayers(starterId, next);
  }

  moveBenchUp(playerId: string) {
    this.lineup.update((list) => {
      const benchPlayers = list
        .filter((p) => !p.isStarting)
        .sort((a, b) => (a.benchOrder ?? 99) - (b.benchOrder ?? 99));

      const idx = benchPlayers.findIndex((p) => p.playerId === playerId);
      if (idx <= 0) return list;

      // Swap with previous
      const temp = benchPlayers[idx].benchOrder;
      benchPlayers[idx] = { ...benchPlayers[idx], benchOrder: benchPlayers[idx - 1].benchOrder };
      benchPlayers[idx - 1] = { ...benchPlayers[idx - 1], benchOrder: temp };

      const starterIds = new Set(list.filter((p) => p.isStarting).map((p) => p.playerId));
      return list.map((p) => {
        if (starterIds.has(p.playerId)) return p;
        const b = benchPlayers.find((bp) => bp.playerId === p.playerId);
        return b ?? p;
      });
    });
  }

  moveBenchDown(playerId: string) {
    this.lineup.update((list) => {
      const benchPlayers = list
        .filter((p) => !p.isStarting)
        .sort((a, b) => (a.benchOrder ?? 99) - (b.benchOrder ?? 99));

      const idx = benchPlayers.findIndex((p) => p.playerId === playerId);
      if (idx < 0 || idx >= benchPlayers.length - 1) return list;

      const temp = benchPlayers[idx].benchOrder;
      benchPlayers[idx] = { ...benchPlayers[idx], benchOrder: benchPlayers[idx + 1].benchOrder };
      benchPlayers[idx + 1] = { ...benchPlayers[idx + 1], benchOrder: temp };

      const starterIds = new Set(list.filter((p) => p.isStarting).map((p) => p.playerId));
      return list.map((p) => {
        if (starterIds.has(p.playerId)) return p;
        const b = benchPlayers.find((bp) => bp.playerId === p.playerId);
        return b ?? p;
      });
    });
  }

  setCaptain(playerId: string) {
    const player = this.lineup().find((p) => p.playerId === playerId);
    if (!player?.isStarting) return;

    this.lineup.update((list) =>
      list.map((p) => ({
        ...p,
        isCaptain: p.playerId === playerId,
        isViceCaptain: p.playerId === playerId ? false : p.isViceCaptain,
      })),
    );
  }

  setViceCaptain(playerId: string) {
    const player = this.lineup().find((p) => p.playerId === playerId);
    if (!player?.isStarting) return;

    this.lineup.update((list) =>
      list.map((p) => ({
        ...p,
        isViceCaptain: p.playerId === playerId,
        isCaptain: p.playerId === playerId ? false : p.isCaptain,
      })),
    );
  }

  saveLineup() {
    const team = this.myTeam();
    if (!team || !this.canSave()) return;

    this.saving.set(true);
    this.error.set(null);
    this.success.set(null);

    const players = this.lineup().map((p) => ({
      playerId: p.playerId,
      position: p.position,
      isStarting: p.isStarting,
      benchOrder: p.benchOrder ?? undefined,
      isCaptain: p.isCaptain,
      isViceCaptain: p.isViceCaptain,
    }));

    this.fantasyService.updateLineup(team.id, this.round(), players).subscribe({
      next: () => {
        this.saving.set(false);
        this.success.set('Lineup saved!');
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(err?.error?.message || 'Failed to save lineup');
      },
    });
  }

  private reassignBenchOrder(list: LineupDraft[]): LineupDraft[] {
    let order = 1;
    return list.map((p) => {
      if (!p.isStarting) {
        return { ...p, benchOrder: order++ };
      }
      return { ...p, benchOrder: null };
    });
  }
}
