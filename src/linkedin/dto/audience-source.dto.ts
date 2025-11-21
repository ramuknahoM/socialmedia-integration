import { IsString, IsOptional, IsBoolean, IsUrl, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// Base DTO for all audience sources
export class AudienceSourceDto {
  @ApiProperty({ description: 'LinkedIn user ID from OAuth' })
  @IsString()
  linkedinUserId: string;

  @ApiPropertyOptional({ description: 'Name for this audience source' })
  @IsString()
  @IsOptional()
  name?: string;
}

// LinkedIn Search - Match MeetAlfred's filters
export class LinkedInSearchDto extends AudienceSourceDto {
  @ApiProperty({ description: 'Search keywords (job title, company name, etc.)' })
  @IsString()
  keywords: string;

  @ApiPropertyOptional({ description: 'Job title filter' })
  @IsString()
  @IsOptional()
  jobTitle?: string;

  @ApiPropertyOptional({ description: 'Company filter' })
  @IsString()
  @IsOptional()
  company?: string;

  @ApiPropertyOptional({ description: 'Location filter' })
  @IsString()
  @IsOptional()
  location?: string;

  @ApiPropertyOptional({ description: 'Industry filter' })
  @IsString()
  @IsOptional()
  industry?: string;

  @ApiPropertyOptional({ description: 'Connection degree filters', type: [String] })
  @IsArray()
  @IsOptional()
  connections?: ('1st' | '2nd' | '3rd')[];

  @ApiPropertyOptional({ description: 'Current companies filter', type: [String] })
  @IsArray()
  @IsOptional()
  currentCompanies?: string[];

  @ApiPropertyOptional({ description: 'Past companies filter', type: [String] })
  @IsArray()
  @IsOptional()
  pastCompanies?: string[];

  @ApiPropertyOptional({ description: 'Profile languages filter', type: [String] })
  @IsArray()
  @IsOptional()
  profileLanguages?: string[];

  @ApiPropertyOptional({ description: 'Schools filter', type: [String] })
  @IsArray()
  @IsOptional()
  schools?: string[];

  @ApiPropertyOptional({ description: 'Locations filter (can be multiple)', type: [String] })
  @IsArray()
  @IsOptional()
  locations?: string[];

  @ApiPropertyOptional({ description: 'Exclude profiles without photos', default: false })
  @IsOptional()
  excludeNoPhoto?: boolean;

  @ApiPropertyOptional({ description: 'Exclude 1st degree connections', default: false })
  @IsOptional()
  excludeFirstDegree?: boolean;

  @ApiPropertyOptional({ description: 'Premium users only', default: false })
  @IsOptional()
  premiumOnly?: boolean;

  @ApiPropertyOptional({ description: 'Limit results', default: 1000 })
  @IsOptional()
  limit?: number;
}

// CSV Upload
export class CsvUploadDto extends AudienceSourceDto {
  @ApiProperty({ description: 'CSV file content as base64 or file path' })
  @IsString()
  csvData: string;

  @ApiPropertyOptional({ description: 'Column mapping (email, firstName, lastName, etc.)' })
  @IsOptional()
  columnMapping?: Record<string, string>;
}

// 1st Degree Connections
export class FirstDegreeConnectionsDto extends AudienceSourceDto {
  @ApiPropertyOptional({ description: 'Filter by keywords', default: false })
  @IsOptional()
  keywords?: string;

  @ApiPropertyOptional({ description: 'Limit results', default: 500 })
  @IsOptional()
  limit?: number;
}

// Posts - Extract leads from LinkedIn Post URL
export class PostsSourceDto extends AudienceSourceDto {
  @ApiProperty({ description: 'LinkedIn Post URL' })
  @IsUrl()
  postUrl: string;

  @ApiPropertyOptional({ description: 'Extract only people who liked', default: false })
  @IsBoolean()
  @IsOptional()
  likesOnly?: boolean;

  @ApiPropertyOptional({ description: 'Extract only people who commented', default: false })
  @IsBoolean()
  @IsOptional()
  commentsOnly?: boolean;

  @ApiPropertyOptional({ description: 'Extract all engagers (likes + comments)', default: true })
  @IsBoolean()
  @IsOptional()
  allEngagers?: boolean;

  @ApiPropertyOptional({ description: 'Limit results', default: 500 })
  @IsOptional()
  limit?: number;
}

// LinkedIn URL - Parse LinkedIn or Sales Navigator search URL
export class LinkedInUrlDto extends AudienceSourceDto {
  @ApiProperty({ description: 'LinkedIn search URL or Sales Navigator search URL' })
  @IsUrl()
  searchUrl: string;

  @ApiPropertyOptional({ description: 'Limit results', default: 2500 })
  @IsOptional()
  limit?: number;
}

// Sales Navigator Searches
export class SalesNavigatorDto extends AudienceSourceDto {
  @ApiProperty({ description: 'Sales Navigator Lead List ID or Saved Search ID' })
  @IsString()
  listId: string;

  @ApiPropertyOptional({ description: 'Type: leads or savedSearch', default: 'leads' })
  @IsString()
  @IsOptional()
  type?: 'leads' | 'savedSearch';

  @ApiPropertyOptional({ description: 'Limit results', default: 2500 })
  @IsOptional()
  limit?: number;
}

// Company Page - Extract employees from company page
export class CompanyPageDto extends AudienceSourceDto {
  @ApiProperty({ description: 'LinkedIn Company Page URL' })
  @IsUrl()
  companyUrl: string;

  @ApiPropertyOptional({ description: 'Filter by job title' })
  @IsString()
  @IsOptional()
  jobTitle?: string;

  @ApiPropertyOptional({ description: 'Filter by department' })
  @IsString()
  @IsOptional()
  department?: string;

  @ApiPropertyOptional({ description: 'Limit results', default: 1000 })
  @IsOptional()
  limit?: number;
}

// Unified Audience Request
export class CreateAudienceDto {
  @ApiProperty({ description: 'LinkedIn user ID from OAuth' })
  @IsString()
  linkedinUserId: string;

  @ApiProperty({ 
    description: 'Audience source type',
    enum: ['linkedinSearch', 'csvUpload', 'firstDegree', 'posts', 'linkedinUrl', 'salesNavigator', 'companyPage']
  })
  @IsString()
  sourceType: 'linkedinSearch' | 'csvUpload' | 'firstDegree' | 'posts' | 'linkedinUrl' | 'salesNavigator' | 'companyPage';

  @ApiProperty({ description: 'Source-specific data' })
  @ValidateNested()
  @Type(() => Object)
  sourceData: LinkedInSearchDto | CsvUploadDto | FirstDegreeConnectionsDto | PostsSourceDto | LinkedInUrlDto | SalesNavigatorDto | CompanyPageDto;

  @ApiPropertyOptional({ description: 'Campaign ID to associate with this audience' })
  @IsString()
  @IsOptional()
  campaignId?: string;
}

