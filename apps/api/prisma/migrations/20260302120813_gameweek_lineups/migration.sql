-- CreateTable
CREATE TABLE "FantasyGameweekLineup" (
    "id" TEXT NOT NULL,
    "fantasyTeamId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "playerId" TEXT NOT NULL,
    "position" "FantasyPickPosition" NOT NULL,
    "isStarting" BOOLEAN NOT NULL DEFAULT true,
    "benchOrder" INTEGER,
    "isCaptain" BOOLEAN NOT NULL DEFAULT false,
    "isViceCaptain" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FantasyGameweekLineup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FantasyGameweekLineup_fantasyTeamId_round_idx" ON "FantasyGameweekLineup"("fantasyTeamId", "round");

-- CreateIndex
CREATE INDEX "FantasyGameweekLineup_playerId_idx" ON "FantasyGameweekLineup"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "FantasyGameweekLineup_fantasyTeamId_round_playerId_key" ON "FantasyGameweekLineup"("fantasyTeamId", "round", "playerId");

-- AddForeignKey
ALTER TABLE "FantasyGameweekLineup" ADD CONSTRAINT "FantasyGameweekLineup_fantasyTeamId_fkey" FOREIGN KEY ("fantasyTeamId") REFERENCES "FantasyTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FantasyGameweekLineup" ADD CONSTRAINT "FantasyGameweekLineup_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
