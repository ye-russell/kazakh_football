import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { FantasyPickPosition } from '@prisma/client';

export class LineupItemDto {
  @IsUUID()
  playerId: string;

  @IsEnum(FantasyPickPosition)
  position: FantasyPickPosition;

  @IsBoolean()
  isStarting: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  benchOrder?: number;

  @IsOptional()
  @IsBoolean()
  isCaptain?: boolean;

  @IsOptional()
  @IsBoolean()
  isViceCaptain?: boolean;
}

export class UpdateLineupDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineupItemDto)
  players: LineupItemDto[];
}
