import { Injectable, Logger, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
import { LinkedInTokenService, LinkedInTokenData } from './linkedin-token.service';

export interface LinkedInOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
}

export interface LinkedInTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type: string;
  scope?: string;
}

@Injectable()
export class LinkedInOAuthService {
  private readonly logger = new Logger(LinkedInOAuthService.name);
  private readonly apiClient: AxiosInstance;
  private readonly oauthConfig: LinkedInOAuthConfig;

  constructor(
    private readonly configService: ConfigService,
    private readonly tokenService: LinkedInTokenService,
  ) {
    // Initialize OAuth configuration
    const clientId = this.configService.get<string>('LINKEDIN_CLIENT_ID');
    const clientSecret = this.configService.get<string>('LINKEDIN_CLIENT_SECRET');
    const redirectUri = this.configService.get<string>('LINKEDIN_REDIRECT_URI');
    const baseUrl = this.configService.get<string>('PUBLIC_URL_LINKEDIN') || 'http://localhost:3000';

    if (!clientId || !clientSecret) {
      this.logger.warn('[LinkedIn OAuth] Credentials not configured - set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET');
      console.log('[LinkedIn OAuth] Configuration check: Missing credentials');
    } else {
      console.log('[LinkedIn OAuth] Configuration check: Credentials found');
    }

    this.oauthConfig = {
      clientId: clientId || '',
      clientSecret: clientSecret || '',
      redirectUri: redirectUri || `${baseUrl}/linkedin/oauth/callback`,
      scopes: [
        'openid',
        'profile',
        'email',
        'w_member_social', // Required for "Share on LinkedIn" product - allows reading/creating posts
        // Note: w_member_social scope requires "Share on LinkedIn" product approval
      ],
    };

    // Log redirect URI for debugging
    console.log('[LinkedIn OAuth] Redirect URI:', this.oauthConfig.redirectUri);

    // Initialize API client
    this.apiClient = axios.create({
      baseURL: 'https://api.linkedin.com/v2',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * Generate OAuth authorization URL
   */
  getAuthorizationUrl(state?: string): string {
    if (!this.oauthConfig.clientId) {
      throw new BadRequestException('LinkedIn OAuth is not configured. Please set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET');
    }

    const stateParam = state || this.generateState();
    const scopes = this.oauthConfig.scopes.join(' ');

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.oauthConfig.clientId,
      redirect_uri: this.oauthConfig.redirectUri,
      state: stateParam,
      scope: scopes,
    });

    const authUrl = `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
    console.log('[LinkedIn OAuth] Generated authorization URL with redirect_uri:', this.oauthConfig.redirectUri);
    return authUrl;
  }

  /**
   * Exchange authorization code for access token
   */
  async exchangeCodeForToken(code: string): Promise<LinkedInTokenData> {
    try {
      if (!this.oauthConfig.clientId || !this.oauthConfig.clientSecret) {
        throw new BadRequestException('LinkedIn OAuth is not configured');
      }

      const tokenUrl = 'https://www.linkedin.com/oauth/v2/accessToken';
      
      const params = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.oauthConfig.redirectUri,
        client_id: this.oauthConfig.clientId,
        client_secret: this.oauthConfig.clientSecret,
      });

      const response = await axios.post<LinkedInTokenResponse>(
        tokenUrl,
        params.toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        },
      );

      const tokenResponse = response.data;

      // Get user profile to extract LinkedIn user ID
      const profile = await this.getUserProfile(tokenResponse.access_token);

      // Calculate expiration date
      const expiresAt = new Date();
      expiresAt.setSeconds(expiresAt.getSeconds() + tokenResponse.expires_in);

      // Store tokens
      const tokenData: LinkedInTokenData = {
        linkedin_user_id: profile.id,
        access_token: tokenResponse.access_token,
        refresh_token: tokenResponse.refresh_token,
        expires_at: expiresAt,
      };

      await this.tokenService.saveTokens(tokenData);

      console.log(`[LinkedIn OAuth] Token exchange successful for user: ${profile.id}`);
      this.logger.log(`[LinkedIn OAuth] Token exchange successful for user: ${profile.id}`);

      return tokenData;
    } catch (error) {
      console.error('[LinkedIn OAuth] Error exchanging code for token:', error);
      this.logger.error('[LinkedIn OAuth] Error exchanging code for token:', error);
      if (axios.isAxiosError(error)) {
        throw new BadRequestException(
          `LinkedIn OAuth error: ${error.response?.data?.error_description || error.message}`,
        );
      }
      throw error;
    }
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshAccessToken(refreshToken: string): Promise<LinkedInTokenData> {
    try {
      if (!this.oauthConfig.clientId || !this.oauthConfig.clientSecret) {
        throw new BadRequestException('LinkedIn OAuth is not configured');
      }

      const tokenUrl = 'https://www.linkedin.com/oauth/v2/accessToken';
      
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: this.oauthConfig.clientId,
        client_secret: this.oauthConfig.clientSecret,
      });

      const response = await axios.post<LinkedInTokenResponse>(
        tokenUrl,
        params.toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        },
      );

      const tokenResponse = response.data;

      // Get user profile to get LinkedIn user ID
      const profile = await this.getUserProfile(tokenResponse.access_token);

      // Calculate expiration date
      const expiresAt = new Date();
      expiresAt.setSeconds(expiresAt.getSeconds() + tokenResponse.expires_in);

      // Update tokens
      const tokenData: LinkedInTokenData = {
        linkedin_user_id: profile.id,
        access_token: tokenResponse.access_token,
        refresh_token: tokenResponse.refresh_token || refreshToken,
        expires_at: expiresAt,
      };

      await this.tokenService.saveTokens(tokenData);

      console.log(`[LinkedIn OAuth] Token refreshed for user: ${profile.id}`);
      this.logger.log(`[LinkedIn OAuth] Token refreshed for user: ${profile.id}`);

      return tokenData;
    } catch (error) {
      console.error('[LinkedIn OAuth] Error refreshing token:', error);
      this.logger.error('[LinkedIn OAuth] Error refreshing token:', error);
      if (axios.isAxiosError(error)) {
        throw new UnauthorizedException(
          `LinkedIn token refresh error: ${error.response?.data?.error_description || error.message}`,
        );
      }
      throw error;
    }
  }

  /**
   * Get user profile using access token
   */
  async getUserProfile(accessToken: string): Promise<{ id: string; firstName?: string; lastName?: string }> {
    try {
      const response = await this.apiClient.get('/userinfo', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      return {
        id: response.data.sub || response.data.id,
        firstName: response.data.given_name,
        lastName: response.data.family_name,
      };
    } catch (error) {
      console.error('[LinkedIn OAuth] Error getting user profile:', error);
      this.logger.error('[LinkedIn OAuth] Error getting user profile:', error);
      // Fallback: try to get ID from token introspection or use a default
      throw new BadRequestException('Failed to get LinkedIn user profile');
    }
  }

  /**
   * Validate access token
   */
  async validateToken(accessToken: string): Promise<boolean> {
    try {
      await this.getUserProfile(accessToken);
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Get valid access token (refresh if needed)
   */
  async getValidAccessToken(linkedinUserId: string): Promise<string> {
    const tokenData = await this.tokenService.getTokensByUserId(linkedinUserId);

    if (!tokenData) {
      throw new UnauthorizedException('LinkedIn user not authenticated');
    }

    // Check if token is expired
    if (this.tokenService.isTokenExpired(tokenData)) {
      if (!tokenData.refresh_token) {
        throw new UnauthorizedException('Token expired and no refresh token available');
      }

      // Refresh token
      const refreshed = await this.refreshAccessToken(tokenData.refresh_token);
      return refreshed.access_token;
    }

    return tokenData.access_token;
  }

  /**
   * Generate random state for CSRF protection
   */
  private generateState(): string {
    return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  }
}

