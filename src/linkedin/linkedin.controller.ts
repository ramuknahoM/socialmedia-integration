import {
  Controller,
  Get,
  Post,
  Query,
  Body,
  Param,
  Res,
  HttpStatus,
  UnauthorizedException,
  BadRequestException,
  UsePipes,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiQuery, ApiParam } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import { Response } from 'express';
import { LinkedInOAuthService } from './services/linkedin-oauth.service';
import { LinkedInFindService } from './services/linkedin-find.service';
import { LinkedInTokenService } from './services/linkedin-token.service';
import { LinkedInAudienceService } from './services/linkedin-audience.service';
import { OAuthCallbackDto } from './dto/oauth-callback.dto';
import { FindPeopleDto } from './dto/find-people.dto';
import { FindPostsDto } from './dto/find-posts.dto';
import { FindPagesDto } from './dto/find-pages.dto';
import {
  LinkedInTokenResponseDto,
  FindPeopleResponseDto,
  FindPostsResponseDto,
  FindPagesResponseDto,
} from './dto/linkedin-response.dto';

@ApiTags('linkedin')
@Controller('linkedin')
export class LinkedInController {
  constructor(
    private readonly oauthService: LinkedInOAuthService,
    private readonly findService: LinkedInFindService,
    private readonly tokenService: LinkedInTokenService,
    private readonly audienceService: LinkedInAudienceService,
  ) {}

  @Get('oauth/authorize')
  @ApiOperation({ summary: 'Get LinkedIn OAuth authorization URL' })
  @ApiResponse({
    status: 200,
    description: 'Returns OAuth authorization URL',
    schema: {
      type: 'object',
      properties: {
        authorizationUrl: { type: 'string' },
        state: { type: 'string' },
      },
    },
  })
  @ApiQuery({
    name: 'state',
    required: false,
    description: 'Optional state parameter for CSRF protection',
  })
  getAuthorizationUrl(@Query('state') state?: string) {
    try {
      const authorizationUrl = this.oauthService.getAuthorizationUrl(state);
      const stateParam = state || 'default';

      return {
        authorizationUrl,
        state: stateParam,
        message: 'Redirect user to authorizationUrl to authenticate',
      };
    } catch (error) {
      throw new BadRequestException(error.message);
    }
  }

  @Get('oauth/callback')
  @ApiOperation({ summary: 'LinkedIn OAuth callback endpoint' })
  @ApiResponse({
    status: 200,
    description: 'OAuth callback processed successfully',
  })
  @ApiQuery({
    name: 'code',
    required: true,
    description: 'Authorization code from LinkedIn',
  })
  @ApiQuery({
    name: 'state',
    required: true,
    description: 'State parameter for CSRF protection',
  })
  async handleCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Query('error_description') errorDescription: string,
    @Res() res: import('express').Response,
  ) {
    try {
      // Check for LinkedIn error first
      if (error) {
        const errorMsg = errorDescription 
          ? `${error}: ${errorDescription}` 
          : error;
        console.error('[LinkedIn OAuth] LinkedIn returned error:', errorMsg);
        return res.redirect(`/ui/linkedin?error=${encodeURIComponent(errorMsg)}`);
      }

      if (!code) {
        console.error('[LinkedIn OAuth] Missing authorization code in callback');
        console.error('[LinkedIn OAuth] Query params:', { code, state, error, errorDescription });
        return res.redirect('/ui/linkedin?error=missing_code&details=No authorization code received from LinkedIn. Please check that the redirect URI matches exactly in your LinkedIn app settings.');
      }

      console.log('[LinkedIn OAuth] Processing callback with code');
      
      // Exchange code for tokens (this automatically saves to database)
      const tokenData = await this.oauthService.exchangeCodeForToken(code);

      console.log('[LinkedIn OAuth] Token exchange successful, redirecting to UI');
      console.log(`[LinkedIn OAuth] User ID: ${tokenData.linkedin_user_id}`);

      // Redirect back to LinkedIn UI with success and user ID
      // The UI will detect the code in URL and handle it
      return res.redirect(
        `/ui/linkedin?code=${code}&state=${state}&linkedin_user_id=${tokenData.linkedin_user_id}&success=true`,
      );
    } catch (error) {
      console.error('[LinkedIn OAuth] Callback error:', error);
      // Redirect to UI with error message
      const errorMessage = encodeURIComponent(error.message || 'Failed to process OAuth callback');
      return res.redirect(`/ui/linkedin?error=${errorMessage}`);
    }
  }

  @Post('oauth/callback')
  @ApiOperation({ summary: 'LinkedIn OAuth callback endpoint (POST)' })
  @ApiResponse({
    status: 200,
    description: 'OAuth callback processed successfully',
  })
  async handleCallbackPost(@Body() callbackDto: OAuthCallbackDto) {
    try {
      const tokenData = await this.oauthService.exchangeCodeForToken(callbackDto.code);

      return {
        success: true,
        message: 'LinkedIn authentication successful',
        data: {
          linkedin_user_id: tokenData.linkedin_user_id,
          expires_at: tokenData.expires_at,
        },
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to process OAuth callback');
    }
  }

  @Get('profile/:linkedinUserId')
  @ApiOperation({ summary: 'Get LinkedIn user profile' })
  @ApiParam({
    name: 'linkedinUserId',
    description: 'LinkedIn user ID',
  })
  @ApiResponse({
    status: 200,
    description: 'User profile retrieved successfully',
  })
  async getProfile(@Param('linkedinUserId') linkedinUserId: string) {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);
      const profile = await this.oauthService.getUserProfile(accessToken);

      return {
        success: true,
        data: profile,
      };
    } catch (error) {
      throw new UnauthorizedException(error.message || 'Failed to get profile');
    }
  }

  @Get('find/people')
  @UsePipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false, // Allow linkedinUserId query param
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      skipMissingProperties: false,
    }),
  )
  @ApiOperation({ summary: 'Find people on LinkedIn' })
  @ApiQuery({
    name: 'linkedinUserId',
    required: true,
    description: 'LinkedIn user ID from OAuth',
  })
  @ApiResponse({
    status: 200,
    description: 'People found successfully',
    type: FindPeopleResponseDto,
  })
  async findPeople(
    @Query('linkedinUserId') linkedinUserId: string,
    @Query('keywords') keywords?: string,
    @Query('connectionsOnly') connectionsOnly?: string,
    @Query('limit') limit?: string,
    @Query('start') start?: string,
  ) {
    console.log('[LinkedIn Controller] findPeople called with:', {
      linkedinUserId,
      keywords,
      connectionsOnly,
      limit,
      start,
    });

    if (!linkedinUserId) {
      throw new BadRequestException('linkedinUserId query parameter is required');
    }

    // Validate and transform query parameters manually
    const queryDto = new FindPeopleDto();
    if (keywords) queryDto.keywords = keywords;
    if (connectionsOnly !== undefined) {
      queryDto.connectionsOnly = connectionsOnly === 'true' || connectionsOnly === '1';
    }
    if (limit) queryDto.limit = parseInt(limit, 10);
    if (start) queryDto.start = parseInt(start, 10);

    // Validate the DTO manually
    const validationPipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    
    try {
      const validatedQuery = await validationPipe.transform(queryDto, {
        type: 'query',
        metatype: FindPeopleDto,
      });

      const result = await this.findService.findPeople(linkedinUserId, {
        keywords: validatedQuery.keywords,
        connectionsOnly: validatedQuery.connectionsOnly || false,
        limit: validatedQuery.limit || 10,
        start: validatedQuery.start || 0,
      });

      return {
        success: true,
        data: result,
      };
    } catch (error) {
      console.error('[LinkedIn Controller] findPeople error:', error);
      if (error instanceof UnauthorizedException || error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(error.message || 'Failed to find people');
    }
  }

  @Get('find/posts')
  @UsePipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false, // Allow linkedinUserId query param
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      skipMissingProperties: false,
    }),
  )
  @ApiOperation({ summary: 'Find posts on LinkedIn' })
  @ApiQuery({
    name: 'linkedinUserId',
    required: true,
    description: 'LinkedIn user ID from OAuth',
  })
  @ApiResponse({
    status: 200,
    description: 'Posts found successfully',
    type: FindPostsResponseDto,
  })
  async findPosts(
    @Query('linkedinUserId') linkedinUserId: string,
    @Query('keywords') keywords?: string,
    @Query('feedOnly') feedOnly?: string,
    @Query('limit') limit?: string,
    @Query('start') start?: string,
  ) {
    console.log('[LinkedIn Controller] findPosts called with:', {
      linkedinUserId,
      keywords,
      feedOnly,
      limit,
      start,
    });

    if (!linkedinUserId) {
      throw new BadRequestException('linkedinUserId query parameter is required');
    }

    // Validate and transform query parameters manually
    const queryDto = new FindPostsDto();
    if (keywords) queryDto.keywords = keywords;
    if (feedOnly !== undefined) {
      queryDto.feedOnly = feedOnly === 'true' || feedOnly === '1';
    }
    if (limit) queryDto.limit = parseInt(limit, 10);
    if (start) queryDto.start = parseInt(start, 10);

    // Validate the DTO manually
    const validationPipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    
    try {
      const validatedQuery = await validationPipe.transform(queryDto, {
        type: 'query',
        metatype: FindPostsDto,
      });

      const result = await this.findService.findPosts(linkedinUserId, {
        keywords: validatedQuery.keywords,
        feedOnly: validatedQuery.feedOnly || false,
        limit: validatedQuery.limit || 10,
        start: validatedQuery.start || 0,
      });

      return {
        success: true,
        data: result,
      };
    } catch (error) {
      console.error('[LinkedIn Controller] findPosts error:', error);
      if (error instanceof UnauthorizedException || error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(error.message || 'Failed to find posts');
    }
  }

  @Get('find/pages')
  @UsePipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false, // Allow linkedinUserId query param
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      skipMissingProperties: false,
    }),
  )
  @ApiOperation({ summary: 'Find company pages on LinkedIn' })
  @ApiQuery({
    name: 'linkedinUserId',
    required: true,
    description: 'LinkedIn user ID from OAuth',
  })
  @ApiResponse({
    status: 200,
    description: 'Company pages found successfully',
    type: FindPagesResponseDto,
  })
  async findPages(
    @Query('linkedinUserId') linkedinUserId: string,
    @Query('keywords') keywords?: string,
    @Query('limit') limit?: string,
    @Query('start') start?: string,
  ) {
    console.log('[LinkedIn Controller] findPages called with:', {
      linkedinUserId,
      keywords,
      limit,
      start,
    });

    if (!linkedinUserId) {
      throw new BadRequestException('linkedinUserId query parameter is required');
    }

    // Validate and transform query parameters manually
    const queryDto = new FindPagesDto();
    if (keywords) queryDto.keywords = keywords;
    if (limit) queryDto.limit = parseInt(limit, 10);
    if (start) queryDto.start = parseInt(start, 10);

    // Validate the DTO manually
    const validationPipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    
    try {
      const validatedQuery = await validationPipe.transform(queryDto, {
        type: 'query',
        metatype: FindPagesDto,
      });

      const result = await this.findService.findPages(linkedinUserId, {
        keywords: validatedQuery.keywords,
        limit: validatedQuery.limit || 10,
        start: validatedQuery.start || 0,
      });

      return {
        success: true,
        data: result,
      };
    } catch (error) {
      console.error('[LinkedIn Controller] findPages error:', error);
      if (error instanceof UnauthorizedException || error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(error.message || 'Failed to find pages');
    }
  }

  @Post('oauth/logout/:linkedinUserId')
  @ApiOperation({ summary: 'Logout and revoke LinkedIn tokens' })
  @ApiParam({
    name: 'linkedinUserId',
    description: 'LinkedIn user ID',
  })
  @ApiResponse({
    status: 200,
    description: 'Logout successful',
  })
  async logout(@Param('linkedinUserId') linkedinUserId: string) {
    try {
      await this.tokenService.deleteTokens(linkedinUserId);

      return {
        success: true,
        message: 'LinkedIn tokens revoked successfully',
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to logout');
    }
  }

  // ==========================================
  // AUDIENCE SOURCES - MeetAlfred Style
  // ==========================================

  @Post('audience/linkedin-search')
  @ApiOperation({ summary: 'Find leads using LinkedIn search (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Leads found successfully' })
  async linkedinSearch(@Body() dto: any) {
    try {
      const result = await this.audienceService.searchLinkedIn(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to search LinkedIn');
    }
  }

  @Post('audience/csv-upload')
  @ApiOperation({ summary: 'Import leads from CSV file (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Leads imported successfully' })
  async csvUpload(@Body() dto: any) {
    try {
      const result = await this.audienceService.parseCsv(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to parse CSV');
    }
  }

  @Post('audience/first-degree')
  @ApiOperation({ summary: 'Get 1st degree connections (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Connections retrieved successfully' })
  async firstDegreeConnections(@Body() dto: any) {
    try {
      const result = await this.audienceService.getFirstDegreeConnections(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to get connections');
    }
  }

  @Post('audience/posts')
  @ApiOperation({ summary: 'Extract leads from LinkedIn Post URL (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Leads extracted successfully' })
  async extractLeadsFromPost(@Body() dto: any) {
    try {
      const result = await this.audienceService.extractLeadsFromPost(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to extract leads from post');
    }
  }

  @Post('audience/linkedin-url')
  @ApiOperation({ summary: 'Parse LinkedIn or Sales Navigator search URL (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Leads parsed successfully' })
  async parseLinkedInUrl(@Body() dto: any) {
    try {
      const result = await this.audienceService.parseLinkedInUrl(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to parse LinkedIn URL');
    }
  }

  @Post('audience/sales-navigator')
  @ApiOperation({ summary: 'Get leads from Sales Navigator (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Leads retrieved successfully' })
  async salesNavigatorLeads(@Body() dto: any) {
    try {
      const result = await this.audienceService.getSalesNavigatorLeads(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to get Sales Navigator leads');
    }
  }

  @Post('audience/company-page')
  @ApiOperation({ summary: 'Extract employees from LinkedIn Company Page (MeetAlfred style)' })
  @ApiResponse({ status: 200, description: 'Employees extracted successfully' })
  async companyPageEmployees(@Body() dto: any) {
    try {
      const result = await this.audienceService.getCompanyEmployees(dto.linkedinUserId, dto);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to get company employees');
    }
  }

  @Post('audience/create')
  @ApiOperation({ summary: 'Create audience from any source type (Unified endpoint)' })
  @ApiResponse({ status: 200, description: 'Audience created successfully' })
  async createAudience(@Body() dto: any) {
    try {
      let result;
      
      switch (dto.sourceType) {
        case 'linkedinSearch':
          result = await this.audienceService.searchLinkedIn(dto.linkedinUserId, dto.sourceData);
          break;
        case 'csvUpload':
          result = await this.audienceService.parseCsv(dto.linkedinUserId, dto.sourceData);
          break;
        case 'firstDegree':
          result = await this.audienceService.getFirstDegreeConnections(dto.linkedinUserId, dto.sourceData);
          break;
        case 'posts':
          result = await this.audienceService.extractLeadsFromPost(dto.linkedinUserId, dto.sourceData);
          break;
        case 'linkedinUrl':
          result = await this.audienceService.parseLinkedInUrl(dto.linkedinUserId, dto.sourceData);
          break;
        case 'salesNavigator':
          result = await this.audienceService.getSalesNavigatorLeads(dto.linkedinUserId, dto.sourceData);
          break;
        case 'companyPage':
          result = await this.audienceService.getCompanyEmployees(dto.linkedinUserId, dto.sourceData);
          break;
        default:
          throw new BadRequestException(`Unknown source type: ${dto.sourceType}`);
      }

      return {
        success: true,
        data: {
          ...result,
          sourceType: dto.sourceType,
          campaignId: dto.campaignId,
        },
      };
    } catch (error) {
      throw new BadRequestException(error.message || 'Failed to create audience');
    }
  }
}

