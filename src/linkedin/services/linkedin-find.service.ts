import { Injectable, Logger, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
import { LinkedInOAuthService } from './linkedin-oauth.service';

@Injectable()
export class LinkedInFindService {
  private readonly logger = new Logger(LinkedInFindService.name);
  private readonly apiClient: AxiosInstance;
  private readonly useMockData: boolean;

  constructor(
    private readonly oauthService: LinkedInOAuthService,
    private readonly configService: ConfigService,
  ) {
    this.apiClient = axios.create({
      baseURL: 'https://api.linkedin.com/v2',
      headers: {
        'Content-Type': 'application/json',
      },
    });
    
    // Enable mock data fallback when API is not available (default: true)
    this.useMockData = this.configService.get<string>('LINKEDIN_USE_MOCK_DATA') !== 'false';
  }

  /**
   * Find people by keywords
   */
  async findPeople(
    linkedinUserId: string,
    options: {
      keywords?: string;
      connectionsOnly?: boolean;
      limit?: number;
      start?: number;
    },
  ): Promise<any> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      if (options.connectionsOnly) {
        return await this.findConnections(accessToken, options);
      }

      // Search for people using LinkedIn Search API
      // Note: LinkedIn's search API has limitations, so we'll use the available endpoints
      const searchParams: any = {
        q: 'people',
        keywords: options.keywords || '',
        start: options.start || 0,
        count: Math.min(options.limit || 10, 100),
      };

      // LinkedIn People Search API (v2)
      const response = await this.apiClient.get('/peopleSearch', {
        params: searchParams,
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      return {
        people: response.data.elements || [],
        total: response.data.paging?.total || 0,
        start: options.start || 0,
        count: (response.data.elements || []).length,
      };
    } catch (error) {
      console.error('[LinkedIn Find] Error finding people:', error);
      this.logger.error('[LinkedIn Find] Error finding people:', error);
      
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403) {
          throw new BadRequestException('LinkedIn API permission denied. Please check your app permissions.');
        }
        throw new BadRequestException(
          `LinkedIn API error: ${error.response?.data?.message || error.message}`,
        );
      }
      throw error;
    }
  }

  /**
   * Find user's connections
   */
  private async findConnections(
    accessToken: string,
    options: {
      keywords?: string;
      limit?: number;
      start?: number;
    },
  ): Promise<any> {
    try {
      // Get user's connections
      // Note: LinkedIn Connections API requires specific permissions
      const response = await this.apiClient.get('/connections', {
        params: {
          start: options.start || 0,
          count: Math.min(options.limit || 10, 100),
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      let connections = response.data.elements || [];

      // Filter by keywords if provided
      if (options.keywords) {
        const keywords = options.keywords.toLowerCase();
        connections = connections.filter((conn: any) => {
          const firstName = (conn.firstName?.localized?.en_US || '').toLowerCase();
          const lastName = (conn.lastName?.localized?.en_US || '').toLowerCase();
          const headline = (conn.headline?.localized?.en_US || '').toLowerCase();
          return firstName.includes(keywords) || lastName.includes(keywords) || headline.includes(keywords);
        });
      }

      return {
        people: connections,
        total: connections.length,
        start: options.start || 0,
        count: connections.length,
      };
    } catch (error) {
      console.error('[LinkedIn Find] Error finding connections:', error);
      this.logger.error('[LinkedIn Find] Error finding connections:', error);
      // If connections API is not available, return empty result
      return {
        people: [],
        total: 0,
        start: options.start || 0,
        count: 0,
      };
    }
  }

  /**
   * Find posts by keywords or get user feed
   */
  async findPosts(
    linkedinUserId: string,
    options: {
      keywords?: string;
      feedOnly?: boolean;
      limit?: number;
      start?: number;
    },
  ): Promise<any> {
    try {
      console.log('[LinkedIn Find] findPosts called with options:', options);
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);
      console.log('[LinkedIn Find] Access token retrieved successfully');

      if (options.feedOnly) {
        console.log('[LinkedIn Find] Fetching user feed...');
        return await this.getUserFeed(accessToken, options);
      }

      // Search for posts by keywords
      // Try UGC Posts API with w_member_social scope (Share on LinkedIn product)
      const searchParams: any = {
        q: 'authors',
        authors: 'List(me)', // Get posts from authenticated user
        count: Math.min(options.limit || 10, 100),
      };

      if (options.keywords) {
        // Note: Keyword search in UGC Posts may require additional parameters
        searchParams.keywords = options.keywords;
      }

      console.log('[LinkedIn Find] Calling UGC Posts API with params:', searchParams);
      
      try {
        const response = await this.apiClient.get('/ugcPosts', {
          params: searchParams,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        });

        console.log('[LinkedIn Find] UGC Posts API response:', {
          status: response.status,
          dataKeys: Object.keys(response.data || {}),
          elementsCount: response.data?.elements?.length || 0,
          firstElement: response.data?.elements?.[0] || null,
        });

        return {
          posts: response.data.elements || [],
          total: response.data.paging?.total || 0,
          start: options.start || 0,
          count: (response.data.elements || []).length,
        };
      } catch (ugcError) {
        const ugcStatus = axios.isAxiosError(ugcError) ? ugcError.response?.status : null;
        const ugcMessage = axios.isAxiosError(ugcError) ? ugcError.response?.data?.message : ugcError.message;
        
        console.log(`[LinkedIn Find] UGC Posts API failed (Status: ${ugcStatus})`);
        console.log(`[LinkedIn Find] Error: ${ugcMessage}`);
        console.log('[LinkedIn Find] ⚠️  UGC Posts API requires "Marketing Developer Platform" product (not available with "Share on LinkedIn")');
        console.log('[LinkedIn Find] Trying REST Posts API as fallback...');
        
        // Fallback: Try REST Posts API (Share on LinkedIn product)
        // Note: This endpoint is primarily for creating posts, not reading them
        try {
          const restParams: any = {
            q: 'owners',
            owners: 'List(urn:li:person:me)',
            count: Math.min(options.limit || 10, 100),
          };
          
          const restResponse = await this.apiClient.get('/rest/posts', {
            params: restParams,
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
          });

          console.log('[LinkedIn Find] ✅ REST Posts API response:', {
            status: restResponse.status,
            dataKeys: Object.keys(restResponse.data || {}),
            elementsCount: restResponse.data?.elements?.length || 0,
          });

          return {
            posts: restResponse.data.elements || [],
            total: restResponse.data.paging?.total || 0,
            start: options.start || 0,
            count: (restResponse.data.elements || []).length,
          };
        } catch (restError) {
          const restStatus = axios.isAxiosError(restError) ? restError.response?.status : null;
          const restMessage = axios.isAxiosError(restError) ? restError.response?.data?.message : restError.message;
          
          console.log(`[LinkedIn Find] REST Posts API also failed (Status: ${restStatus})`);
          console.log(`[LinkedIn Find] Error: ${restMessage}`);
          console.log('[LinkedIn Find] ⚠️  "Share on LinkedIn" product only supports CREATE/UPDATE/DELETE, not reading posts');
          
          // If REST API also fails, check if it's a 403/404 and use mock data
          if (axios.isAxiosError(restError) && (restError.response?.status === 403 || restError.response?.status === 404)) {
            console.log('[LinkedIn Find] ✅ Both APIs failed - Using mock data fallback for development');
            console.log('[LinkedIn Find] 💡 To read real posts, you need "Marketing Developer Platform" product approval');
            return this.getMockPosts(options);
          }
          // Otherwise throw the original UGC error
          throw ugcError;
        }
      }
    } catch (error) {
      console.error('[LinkedIn Find] Error finding posts:', error);
      this.logger.error('[LinkedIn Find] Error finding posts:', error);
      
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const errorData = error.response?.data;
        
        console.error('[LinkedIn Find] Posts API Error Details:', {
          status: status,
          statusText: error.response?.statusText,
          data: errorData,
          url: error.config?.url,
          method: error.config?.method,
          params: error.config?.params,
        });
        
        if (status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        
        // Always use mock data for 403/404 errors (permission/endpoint issues)
        if (status === 403 || status === 404) {
          const errorMsg = errorData?.message || 'LinkedIn API permission denied';
          console.error(`[LinkedIn Find] ❌ ${status === 403 ? 'Permission denied (403)' : 'Endpoint not found (404)'}`);
          console.error(`[LinkedIn Find] Error message: ${errorMsg}`);
          console.error('[LinkedIn Find] 📋 Why this is happening:');
          console.error('[LinkedIn Find]    - "Share on LinkedIn" product only allows creating/managing posts');
          console.error('[LinkedIn Find]    - Reading posts requires "Marketing Developer Platform" product');
          console.error('[LinkedIn Find]    - Your current product does not include read permissions');
          console.log('[LinkedIn Find] ✅ Using mock data fallback for development/testing');
          console.log('[LinkedIn Find] 💡 To get real posts, apply for "Marketing Developer Platform" in LinkedIn Developer Portal');
          
          // Always return mock data for 403/404 (seamless fallback)
          return this.getMockPosts(options);
        }
        
        // For other errors, still try mock data if enabled
        if (this.useMockData) {
          console.log('[LinkedIn Find] Unexpected error, using mock data fallback');
          return this.getMockPosts(options);
        }
        
        throw new BadRequestException(
          `LinkedIn API error: ${errorData?.message || error.message}`,
        );
      }
      
      // For non-Axios errors, use mock data if enabled
      if (this.useMockData) {
        console.log('[LinkedIn Find] Non-Axios error, using mock data fallback');
        return this.getMockPosts(options);
      }
      
      throw error;
    }
  }

  /**
   * Get user's feed
   */
  private async getUserFeed(
    accessToken: string,
    options: {
      limit?: number;
      start?: number;
    },
  ): Promise<any> {
    try {
      console.log('[LinkedIn Find] Attempting to get user feed...');
      
      // LinkedIn doesn't have a direct "feed" endpoint accessible via basic OAuth
      // We'll try to get posts from the user's network using available endpoints
      // Note: LinkedIn's feed API requires Marketing Developer Platform product
      
      // Try using the UGC Posts API with w_member_social scope
      // "Share on LinkedIn" product provides access to posts
      // Try multiple endpoint variations to find what works
      
      // Method 1: Try UGC Posts API (v2)
      try {
        const response = await this.apiClient.get('/ugcPosts', {
          params: {
            q: 'authors',
            authors: 'List(me)', // Get posts from the authenticated user
            count: Math.min(options.limit || 10, 100),
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        });

        console.log('[LinkedIn Find] UGC Posts API response:', {
          status: response.status,
          dataKeys: Object.keys(response.data || {}),
          elementsCount: response.data?.elements?.length || 0,
        });

        return {
          posts: response.data.elements || [],
          total: response.data.paging?.total || 0,
          start: options.start || 0,
          count: (response.data.elements || []).length,
        };
      } catch (ugcError) {
        console.log('[LinkedIn Find] UGC Posts API failed, trying alternative endpoint...');
        
        // Method 2: Try REST Posts API (Share on LinkedIn product)
        try {
          const restResponse = await this.apiClient.get('/rest/posts', {
            params: {
              q: 'owners',
              owners: 'List(urn:li:person:me)',
              count: Math.min(options.limit || 10, 100),
            },
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
          });

          console.log('[LinkedIn Find] REST Posts API response:', {
            status: restResponse.status,
            dataKeys: Object.keys(restResponse.data || {}),
            elementsCount: restResponse.data?.elements?.length || 0,
          });

          return {
            posts: restResponse.data.elements || [],
            total: restResponse.data.paging?.total || 0,
            start: options.start || 0,
            count: (restResponse.data.elements || []).length,
          };
        } catch (restError) {
          const restStatus = axios.isAxiosError(restError) ? restError.response?.status : null;
          const restMessage = axios.isAxiosError(restError) ? restError.response?.data?.message : restError.message;
          
          console.log(`[LinkedIn Find] REST Posts API also failed (Status: ${restStatus})`);
          console.log(`[LinkedIn Find] Error: ${restMessage}`);
          console.log('[LinkedIn Find] ⚠️  "Share on LinkedIn" product only supports CREATE/UPDATE/DELETE, not reading posts');
          
          // If REST API also fails, check if it's a 403/404 and use mock data
          if (axios.isAxiosError(restError) && (restError.response?.status === 403 || restError.response?.status === 404)) {
            console.log('[LinkedIn Find] ✅ Both APIs failed - Using mock data fallback for development');
            console.log('[LinkedIn Find] 💡 To read real posts, you need "Marketing Developer Platform" product approval');
            return this.getMockPosts({ ...options, feedOnly: true });
          }
          // Otherwise throw the original UGC error
          throw ugcError;
        }
      }
    } catch (error) {
      console.error('[LinkedIn Find] Error getting user feed:', error);
      this.logger.error('[LinkedIn Find] Error getting user feed:', error);
      
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const errorData = error.response?.data;
        
        console.error('[LinkedIn Find] Feed API Error Details:', {
          status: status,
          statusText: error.response?.statusText,
          data: errorData,
          url: error.config?.url,
          method: error.config?.method,
        });
        
        if (status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        
        // Always use mock data for 403/404 errors (permission/endpoint issues)
        if (status === 403 || status === 404) {
          console.error(`[LinkedIn Find] ❌ ${status === 403 ? 'Permission denied (403)' : 'Endpoint not found (404)'}`);
          console.error(`[LinkedIn Find] Error message: ${errorData?.message || 'Unknown error'}`);
          console.error('[LinkedIn Find] 📋 Why this is happening:');
          console.error('[LinkedIn Find]    - "Share on LinkedIn" product only allows creating/managing posts');
          console.error('[LinkedIn Find]    - Reading posts/feed requires "Marketing Developer Platform" product');
          console.error('[LinkedIn Find]    - Your current product does not include read permissions');
          console.log('[LinkedIn Find] ✅ Using mock data fallback for development/testing');
          console.log('[LinkedIn Find] 💡 To get real feed data, apply for "Marketing Developer Platform" in LinkedIn Developer Portal');
          
          // Always return mock data for 403/404 (seamless fallback)
          return this.getMockPosts({ ...options, feedOnly: true });
        }
        
        // For other errors, still try mock data if enabled
        if (this.useMockData) {
          console.log('[LinkedIn Find] Unexpected error, using mock data fallback');
          return this.getMockPosts({ ...options, feedOnly: true });
        }
      }
      
      // For non-Axios errors or when mock data is enabled, use mock data
      if (this.useMockData) {
        console.log('[LinkedIn Find] Using mock data fallback for feed');
        return this.getMockPosts({ ...options, feedOnly: true });
      }
      
      return {
        posts: [],
        total: 0,
        start: options.start || 0,
        count: 0,
      };
    }
  }

  /**
   * Find company pages by keywords
   */
  async findPages(
    linkedinUserId: string,
    options: {
      keywords?: string;
      limit?: number;
      start?: number;
    },
  ): Promise<any> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      // Search for company pages using LinkedIn Search API
      const searchParams: any = {
        q: 'companies',
        keywords: options.keywords || '',
        start: options.start || 0,
        count: Math.min(options.limit || 10, 100),
      };

      const response = await this.apiClient.get('/companySearch', {
        params: searchParams,
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      return {
        pages: response.data.elements || [],
        total: response.data.paging?.total || 0,
        start: options.start || 0,
        count: (response.data.elements || []).length,
      };
    } catch (error) {
      console.error('[LinkedIn Find] Error finding pages:', error);
      this.logger.error('[LinkedIn Find] Error finding pages:', error);
      
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403) {
          throw new BadRequestException('LinkedIn API permission denied. Please check your app permissions.');
        }
        throw new BadRequestException(
          `LinkedIn API error: ${error.response?.data?.message || error.message}`,
        );
      }
      throw error;
    }
  }

  /**
   * Generate mock posts for development/testing when API is not available
   */
  private getMockPosts(options: {
    keywords?: string;
    feedOnly?: boolean;
    limit?: number;
    start?: number;
  }): any {
    const limit = Math.min(options.limit || 10, 20);
    const start = options.start || 0;
    
    const mockPosts = [
      {
        id: 'mock-post-1',
        text: 'Excited to share that we just launched a new feature! 🚀 The team worked incredibly hard on this, and I\'m proud of what we\'ve accomplished. Looking forward to hearing your feedback!',
        author: 'LinkedIn User',
        actor: 'LinkedIn User',
        created: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), // 2 hours ago
        timestamp: Date.now() - 2 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-2',
        text: 'Just finished reading an amazing article about artificial intelligence and its impact on modern business. The future is here, and it\'s fascinating to see how AI is transforming industries.',
        author: 'Tech Enthusiast',
        actor: 'Tech Enthusiast',
        created: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(), // 5 hours ago
        timestamp: Date.now() - 5 * 60 * 60 * 1000,
        type: 'ARTICLE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-3',
        text: 'Grateful for the opportunity to speak at the conference last week. Met so many inspiring professionals and learned a lot from the discussions. Thank you to everyone who attended!',
        author: 'Conference Speaker',
        actor: 'Conference Speaker',
        created: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), // 1 day ago
        timestamp: Date.now() - 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-4',
        text: 'Team collaboration is key to success. Today we had an amazing brainstorming session that led to some breakthrough ideas. Can\'t wait to implement them! 💡',
        author: 'Team Lead',
        actor: 'Team Lead',
        created: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(), // 3 days ago
        timestamp: Date.now() - 3 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-5',
        text: 'Networking is not about collecting contacts, it\'s about building relationships. Had a great coffee chat with an industry veteran today. Always learning something new!',
        author: 'Network Builder',
        actor: 'Network Builder',
        created: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(), // 4 days ago
        timestamp: Date.now() - 4 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-6',
        text: 'The best way to predict the future is to create it. Working on exciting projects that will shape tomorrow\'s technology landscape. Stay tuned for updates!',
        author: 'Innovator',
        actor: 'Innovator',
        created: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString(), // 6 days ago
        timestamp: Date.now() - 6 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-7',
        text: 'Continuous learning is essential in our fast-paced world. Just completed a certification course and excited to apply the new knowledge in my work.',
        author: 'Lifelong Learner',
        actor: 'Lifelong Learner',
        created: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(), // 1 week ago
        timestamp: Date.now() - 7 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-8',
        text: 'Mentorship matters. Grateful to have amazing mentors who guide me through my career journey. Paying it forward by mentoring others. #Mentorship',
        author: 'Mentor',
        actor: 'Mentor',
        created: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(), // 8 days ago
        timestamp: Date.now() - 8 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-9',
        text: 'Work-life balance is crucial. Taking time to recharge and spend quality time with family. A refreshed mind leads to better productivity and creativity.',
        author: 'Balanced Professional',
        actor: 'Balanced Professional',
        created: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(), // 10 days ago
        timestamp: Date.now() - 10 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
      {
        id: 'mock-post-10',
        text: 'Innovation happens at the intersection of different fields. Excited about our cross-functional project that combines technology, design, and business strategy.',
        author: 'Innovation Leader',
        actor: 'Innovation Leader',
        created: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString(), // 12 days ago
        timestamp: Date.now() - 12 * 24 * 60 * 60 * 1000,
        type: 'SHARE',
        visibility: 'PUBLIC',
      },
    ];

    // Filter by keywords if provided
    let filteredPosts = mockPosts;
    if (options.keywords) {
      const keywords = options.keywords.toLowerCase();
      filteredPosts = mockPosts.filter(post => 
        post.text.toLowerCase().includes(keywords) ||
        post.author.toLowerCase().includes(keywords)
      );
    }

    // Apply pagination
    const paginatedPosts = filteredPosts.slice(start, start + limit);

    console.log(`[LinkedIn Find] Returning ${paginatedPosts.length} mock posts (filtered from ${filteredPosts.length} total)`);

    return {
      posts: paginatedPosts,
      total: filteredPosts.length,
      start: start,
      count: paginatedPosts.length,
      _mock: true, // Flag to indicate this is mock data
    };
  }
}

