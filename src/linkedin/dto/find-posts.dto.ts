import { IsString, IsOptional, IsBoolean, IsInt, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class FindPostsDto {
  @ApiProperty({
    description: 'Search keywords or topic for posts',
    example: 'artificial intelligence',
    required: false,
  })
  @IsString()
  @IsOptional()
  keywords?: string;

  @ApiProperty({
    description: 'Fetch user feed only (no search)',
    example: false,
    required: false,
    default: false,
  })
  @IsBoolean()
  @IsOptional()
  @Type(() => Boolean)
  feedOnly?: boolean;

  @ApiProperty({
    description: 'Number of results to return',
    example: 10,
    required: false,
    default: 10,
  })
  @IsInt()
  @Min(1)
  @IsOptional()
  @Type(() => Number)
  limit?: number;

  @ApiProperty({
    description: 'Starting position for pagination',
    example: 0,
    required: false,
    default: 0,
  })
  @IsInt()
  @Min(0)
  @IsOptional()
  @Type(() => Number)
  start?: number;
}

