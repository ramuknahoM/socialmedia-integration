import { ApiProperty } from '@nestjs/swagger';

export class LinkedInTokenResponseDto {
  @ApiProperty({ description: 'LinkedIn access token' })
  access_token: string;

  @ApiProperty({ description: 'LinkedIn refresh token' })
  refresh_token?: string;

  @ApiProperty({ description: 'Token expiration time in seconds' })
  expires_in: number;

  @ApiProperty({ description: 'Token type', example: 'Bearer' })
  token_type: string;

  @ApiProperty({ description: 'LinkedIn user ID' })
  linkedin_user_id?: string;
}

export class LinkedInProfileDto {
  @ApiProperty({ description: 'LinkedIn user ID' })
  id: string;

  @ApiProperty({ description: 'First name' })
  firstName?: string;

  @ApiProperty({ description: 'Last name' })
  lastName?: string;

  @ApiProperty({ description: 'Profile picture URL' })
  profilePicture?: string;

  @ApiProperty({ description: 'Headline' })
  headline?: string;
}

export class FindPeopleResponseDto {
  @ApiProperty({ description: 'List of people found' })
  people: any[];

  @ApiProperty({ description: 'Total number of results' })
  total: number;

  @ApiProperty({ description: 'Starting position' })
  start: number;

  @ApiProperty({ description: 'Number of results returned' })
  count: number;
}

export class FindPostsResponseDto {
  @ApiProperty({ description: 'List of posts found' })
  posts: any[];

  @ApiProperty({ description: 'Total number of results' })
  total: number;

  @ApiProperty({ description: 'Starting position' })
  start: number;

  @ApiProperty({ description: 'Number of results returned' })
  count: number;
}

export class FindPagesResponseDto {
  @ApiProperty({ description: 'List of company pages found' })
  pages: any[];

  @ApiProperty({ description: 'Total number of results' })
  total: number;

  @ApiProperty({ description: 'Starting position' })
  start: number;

  @ApiProperty({ description: 'Number of results returned' })
  count: number;
}

