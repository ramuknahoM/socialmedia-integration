import { Injectable, Logger, BadRequestException, UnauthorizedException } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import { LinkedInOAuthService } from './linkedin-oauth.service';
import {
  LinkedInSearchDto,
  CsvUploadDto,
  FirstDegreeConnectionsDto,
  PostsSourceDto,
  LinkedInUrlDto,
  SalesNavigatorDto,
  CompanyPageDto,
} from '../dto/audience-source.dto';

export interface Lead {
  id: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  headline?: string;
  profileUrl?: string;
  company?: string;
  jobTitle?: string;
  location?: string;
  email?: string;
  phone?: string;
  linkedinId?: string;
  profileImageUrl?: string;
  source: string;
  sourceData?: any;
  createdAt: Date;
}

@Injectable()
export class LinkedInAudienceService {
  private readonly logger = new Logger(LinkedInAudienceService.name);
  private readonly apiClient: AxiosInstance;

  constructor(
    private readonly oauthService: LinkedInOAuthService,
  ) {
    this.apiClient = axios.create({
      baseURL: 'https://api.linkedin.com/v2',
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * LinkedIn Search - Find leads using LinkedIn search (MeetAlfred style)
   * Tries multiple endpoint variations to match MeetAlfred's functionality
   */
  async searchLinkedIn(
    linkedinUserId: string,
    options: LinkedInSearchDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);
      
      // Build comprehensive search parameters (like MeetAlfred)
      const searchParams: any = {
        keywords: options.keywords,
        count: Math.min(options.limit || 1000, 1000),
        start: 0,
      };

      // Add filters (matching MeetAlfred's interface)
      if (options.jobTitle) searchParams.title = options.jobTitle;
      if (options.company) searchParams.currentCompany = options.company;
      if (options.location) searchParams.geoUrn = this.locationToGeoUrn(options.location);
      if (options.industry) searchParams.industry = options.industry;
      
      // Connection filters
      if (options.connections && options.connections.length > 0) {
        searchParams.network = options.connections.map(c => {
          if (c === '1st') return 'F';
          if (c === '2nd') return 'S';
          if (c === '3rd') return 'O';
          return 'F';
        }).join(',');
      }

      // Current companies
      if (options.currentCompanies && options.currentCompanies.length > 0) {
        searchParams.currentCompany = options.currentCompanies.join(' OR ');
      }

      // Past companies
      if (options.pastCompanies && options.pastCompanies.length > 0) {
        searchParams.pastCompany = options.pastCompanies.join(' OR ');
      }

      // Profile languages
      if (options.profileLanguages && options.profileLanguages.length > 0) {
        searchParams.profileLanguage = options.profileLanguages.join(',');
      }

      // Schools
      if (options.schools && options.schools.length > 0) {
        searchParams.school = options.schools.join(' OR ');
      }

      // Locations
      if (options.locations && options.locations.length > 0) {
        searchParams.geoUrn = options.locations.map(loc => this.locationToGeoUrn(loc)).join(',');
      }

      // Exclude filters
      if (options.excludeNoPhoto) searchParams.hasPhoto = true;
      if (options.excludeFirstDegree) searchParams.excludeFirstDegree = true;
      if (options.premiumOnly) searchParams.premiumOnly = true;

      console.log('[LinkedIn Audience] Searching LinkedIn with comprehensive params:', searchParams);

      // Try multiple endpoint variations (MeetAlfred likely uses Sales Navigator or advanced search)
      
      // Method 1: Try Sales Navigator Search API (if available)
      try {
        const response = await this.apiClient.get('/salesSearch', {
          params: {
            ...searchParams,
            q: 'people',
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        });

        console.log('[LinkedIn Audience] ✅ Sales Navigator Search API worked!');
        return this.mapSearchResults(response.data, options);
      } catch (salesError) {
        console.log('[LinkedIn Audience] Sales Navigator API not available, trying standard search...');
      }

      // Method 2: Try People Search API (v2)
      try {
        const response = await this.apiClient.get('/peopleSearch', {
          params: {
            ...searchParams,
            q: 'people',
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        });

        console.log('[LinkedIn Audience] ✅ People Search API worked!');
        return this.mapSearchResults(response.data, options);
      } catch (peopleError) {
        console.log('[LinkedIn Audience] People Search API failed, trying search API...');
      }

      // Method 3: Try Search API (v2)
      try {
        const response = await this.apiClient.get('/search', {
          params: {
            ...searchParams,
            q: 'people',
            type: 'PEOPLE',
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        });

        console.log('[LinkedIn Audience] ✅ Search API worked!');
        return this.mapSearchResults(response.data, options);
      } catch (searchError) {
        console.log('[LinkedIn Audience] Search API failed, trying profile search...');
      }

      // Method 4: Try Profile Search (legacy)
      try {
        const response = await this.apiClient.get('/people', {
          params: {
            ...searchParams,
            q: 'people',
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });

        console.log('[LinkedIn Audience] ✅ Profile Search API worked!');
        return this.mapSearchResults(response.data, options);
      } catch (profileError) {
        console.log('[LinkedIn Audience] All search APIs failed, using mock data');
      }

      // If all APIs fail, return mock data
      return this.getMockSearchResults(options);

    } catch (error) {
      console.error('[LinkedIn Audience] Error in LinkedIn search:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403) {
          console.log('[LinkedIn Audience] LinkedIn Search API requires additional permissions');
          console.log('[LinkedIn Audience] 💡 MeetAlfred likely uses Sales Navigator API or has approved products');
          console.log('[LinkedIn Audience] Using mock data for development');
          return this.getMockSearchResults(options);
        }
      }
      // Fallback to mock data
      return this.getMockSearchResults(options);
    }
  }

  /**
   * Map API response to Lead format
   */
  private mapSearchResults(data: any, options: LinkedInSearchDto): { leads: Lead[]; total: number } {
    const elements = data.elements || data.results || data.people || [];
    
    const leads: Lead[] = elements.map((person: any) => ({
      id: person.id || person.entityUrn?.split(':').pop() || this.generateId(),
      firstName: person.firstName?.localized?.en_US || person.firstName || person.givenName,
      lastName: person.lastName?.localized?.en_US || person.lastName || person.familyName,
      fullName: `${person.firstName?.localized?.en_US || person.firstName || person.givenName || ''} ${person.lastName?.localized?.en_US || person.lastName || person.familyName || ''}`.trim(),
      headline: person.headline?.localized?.en_US || person.headline || person.professionalHeadline,
      profileUrl: person.profileUrl || person.publicIdentifier || `https://www.linkedin.com/in/${person.id || person.entityUrn?.split(':').pop()}`,
      company: person.companyName || person.currentPositions?.[0]?.companyName || person.positions?.values?.[0]?.company?.name,
      jobTitle: person.currentPositions?.[0]?.title || person.positions?.values?.[0]?.title || person.headline,
      location: person.location?.name || person.geoLocationName,
      linkedinId: person.id || person.entityUrn?.split(':').pop(),
      profileImageUrl: person.profilePicture?.displayImage || person.profileImage,
      source: 'linkedinSearch',
      sourceData: options,
      createdAt: new Date(),
    }));

    return {
      leads,
      total: data.paging?.total || data.total || leads.length,
    };
  }

  /**
   * Convert location string to LinkedIn geo URN format
   */
  private locationToGeoUrn(location: string): string {
    // This is a simplified conversion - LinkedIn uses geo URNs like "urn:li:geo:103644278"
    // In a real implementation, you'd need a location-to-URN mapping
    // For now, return the location as-is and let LinkedIn handle it
    return location;
  }

  /**
   * CSV Upload - Parse CSV and extract leads
   */
  async parseCsv(
    linkedinUserId: string,
    options: CsvUploadDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      // Parse CSV data
      const csvLines = options.csvData.split('\n').filter(line => line.trim());
      const headers = csvLines[0].split(',').map(h => h.trim());
      const leads: Lead[] = [];

      for (let i = 1; i < csvLines.length; i++) {
        const values = csvLines[i].split(',').map(v => v.trim());
        const lead: Lead = {
          id: this.generateId(),
          source: 'csvUpload',
          sourceData: options,
          createdAt: new Date(),
        };

        headers.forEach((header, index) => {
          const value = values[index];
          const mappedKey = options.columnMapping?.[header] || header.toLowerCase();
          
          switch (mappedKey) {
            case 'firstname':
            case 'first_name':
              lead.firstName = value;
              break;
            case 'lastname':
            case 'last_name':
              lead.lastName = value;
              break;
            case 'fullname':
            case 'full_name':
            case 'name':
              lead.fullName = value;
              break;
            case 'email':
              lead.email = value;
              break;
            case 'phone':
            case 'phonenumber':
            case 'phone_number':
              lead.phone = value;
              break;
            case 'company':
              lead.company = value;
              break;
            case 'jobtitle':
            case 'job_title':
            case 'title':
              lead.jobTitle = value;
              break;
            case 'location':
              lead.location = value;
              break;
            case 'linkedinurl':
            case 'linkedin_url':
            case 'profileurl':
            case 'profile_url':
              lead.profileUrl = value;
              break;
          }
        });

        if (!lead.fullName && lead.firstName && lead.lastName) {
          lead.fullName = `${lead.firstName} ${lead.lastName}`.trim();
        }

        leads.push(lead);
      }

      console.log(`[LinkedIn Audience] Parsed ${leads.length} leads from CSV`);

      return {
        leads,
        total: leads.length,
      };
    } catch (error) {
      console.error('[LinkedIn Audience] Error parsing CSV:', error);
      throw new BadRequestException('Failed to parse CSV file');
    }
  }

  /**
   * 1st Degree Connections - Get user's connections
   */
  async getFirstDegreeConnections(
    linkedinUserId: string,
    options: FirstDegreeConnectionsDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      console.log('[LinkedIn Audience] Fetching 1st degree connections...');

      // Get user's profile first to get their ID
      const profileResponse = await this.apiClient.get('/me', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      const userId = profileResponse.data.id;

      // Get connections
      const response = await this.apiClient.get(`/people/(id:${userId})/connections`, {
        params: {
          count: Math.min(options.limit || 500, 500),
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      });

      const leads: Lead[] = (response.data.elements || []).map((connection: any) => ({
        id: connection.id || this.generateId(),
        firstName: connection.firstName?.localized?.en_US || connection.firstName,
        lastName: connection.lastName?.localized?.en_US || connection.lastName,
        fullName: `${connection.firstName?.localized?.en_US || ''} ${connection.lastName?.localized?.en_US || ''}`.trim(),
        headline: connection.headline?.localized?.en_US || connection.headline,
        profileUrl: connection.profileUrl || `https://www.linkedin.com/in/${connection.id}`,
        company: connection.positions?.values?.[0]?.company?.name,
        jobTitle: connection.positions?.values?.[0]?.title,
        location: connection.location?.name,
        linkedinId: connection.id,
        source: 'firstDegree',
        sourceData: options,
        createdAt: new Date(),
      }));

      // Filter by keywords if provided
      let filteredLeads = leads;
      if (options.keywords) {
        const keywords = options.keywords.toLowerCase();
        filteredLeads = leads.filter(lead =>
          lead.fullName?.toLowerCase().includes(keywords) ||
          lead.headline?.toLowerCase().includes(keywords) ||
          lead.company?.toLowerCase().includes(keywords) ||
          lead.jobTitle?.toLowerCase().includes(keywords)
        );
      }

      return {
        leads: filteredLeads,
        total: filteredLeads.length,
      };
    } catch (error) {
      console.error('[LinkedIn Audience] Error fetching connections:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403) {
          console.log('[LinkedIn Audience] Connections API requires additional permissions, using mock data');
          return this.getMockConnections(options);
        }
      }
      throw error;
    }
  }

  /**
   * Posts - Extract leads from LinkedIn Post URL
   */
  async extractLeadsFromPost(
    linkedinUserId: string,
    options: PostsSourceDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      // Extract post ID from URL
      const postId = this.extractPostIdFromUrl(options.postUrl);
      if (!postId) {
        throw new BadRequestException('Invalid LinkedIn post URL');
      }

      console.log(`[LinkedIn Audience] Extracting leads from post: ${postId}`);

      // Get post details
      const postResponse = await this.apiClient.get(`/ugcPosts/${postId}`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      });

      const leads: Lead[] = [];

      // Extract people who liked
      if (options.allEngagers || options.likesOnly) {
        try {
          const likesResponse = await this.apiClient.get(`/socialActions/(id:${postId})/likes`, {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
          });

          (likesResponse.data.elements || []).forEach((like: any) => {
            leads.push({
              id: like.actor?.id || this.generateId(),
              firstName: like.actor?.firstName,
              lastName: like.actor?.lastName,
              fullName: `${like.actor?.firstName || ''} ${like.actor?.lastName || ''}`.trim(),
              profileUrl: like.actor?.profileUrl,
              linkedinId: like.actor?.id,
              source: 'posts',
              sourceData: { ...options, engagementType: 'like' },
              createdAt: new Date(),
            });
          });
        } catch (error) {
          console.log('[LinkedIn Audience] Could not fetch likes, continuing...');
        }
      }

      // Extract people who commented
      if (options.allEngagers || options.commentsOnly) {
        try {
          const commentsResponse = await this.apiClient.get(`/ugcPosts/${postId}/comments`, {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Restli-Protocol-Version': '2.0.0',
            },
          });

          (commentsResponse.data.elements || []).forEach((comment: any) => {
            leads.push({
              id: comment.actor?.id || this.generateId(),
              firstName: comment.actor?.firstName,
              lastName: comment.actor?.lastName,
              fullName: `${comment.actor?.firstName || ''} ${comment.actor?.lastName || ''}`.trim(),
              profileUrl: comment.actor?.profileUrl,
              linkedinId: comment.actor?.id,
              source: 'posts',
              sourceData: { ...options, engagementType: 'comment' },
              createdAt: new Date(),
            });
          });
        } catch (error) {
          console.log('[LinkedIn Audience] Could not fetch comments, continuing...');
        }
      }

      // Remove duplicates
      const uniqueLeads = Array.from(
        new Map(leads.map(lead => [lead.linkedinId || lead.id, lead])).values()
      ).slice(0, options.limit || 500);

      return {
        leads: uniqueLeads,
        total: uniqueLeads.length,
      };
    } catch (error) {
      console.error('[LinkedIn Audience] Error extracting leads from post:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403 || error.response?.status === 404) {
          console.log('[LinkedIn Audience] Post engagement API requires additional permissions, using mock data');
          return this.getMockPostLeads(options);
        }
      }
      throw error;
    }
  }

  /**
   * LinkedIn URL - Parse LinkedIn or Sales Navigator search URL
   */
  async parseLinkedInUrl(
    linkedinUserId: string,
    options: LinkedInUrlDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      // Extract search parameters from URL
      const url = new URL(options.searchUrl);
      const searchParams = new URLSearchParams(url.search);

      // Parse LinkedIn search URL parameters
      const keywords = searchParams.get('keywords') || '';
      const title = searchParams.get('title') || '';
      const company = searchParams.get('company') || '';
      const location = searchParams.get('location') || '';

      console.log('[LinkedIn Audience] Parsing LinkedIn URL:', { keywords, title, company, location });

      // Use LinkedIn search with extracted parameters
      return await this.searchLinkedIn(linkedinUserId, {
        linkedinUserId,
        keywords,
        jobTitle: title || undefined,
        company: company || undefined,
        location: location || undefined,
        limit: options.limit || 2500,
      });
    } catch (error) {
      console.error('[LinkedIn Audience] Error parsing LinkedIn URL:', error);
      throw new BadRequestException('Failed to parse LinkedIn URL');
    }
  }

  /**
   * Sales Navigator - Get leads from Sales Navigator lists
   */
  async getSalesNavigatorLeads(
    linkedinUserId: string,
    options: SalesNavigatorDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      console.log(`[LinkedIn Audience] Fetching Sales Navigator ${options.type}: ${options.listId}`);

      // Sales Navigator API endpoints (may require special permissions)
      const endpoint = options.type === 'savedSearch'
        ? `/salesNavigator/searches/${options.listId}/results`
        : `/salesNavigator/leadLists/${options.listId}/leads`;

      const response = await this.apiClient.get(endpoint, {
        params: {
          count: Math.min(options.limit || 2500, 2500),
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      });

      const leads: Lead[] = (response.data.elements || []).map((lead: any) => ({
        id: lead.id || this.generateId(),
        firstName: lead.firstName,
        lastName: lead.lastName,
        fullName: `${lead.firstName || ''} ${lead.lastName || ''}`.trim(),
        headline: lead.headline,
        profileUrl: lead.profileUrl,
        company: lead.companyName,
        jobTitle: lead.title,
        location: lead.location,
        email: lead.email,
        phone: lead.phone,
        linkedinId: lead.id,
        source: 'salesNavigator',
        sourceData: options,
        createdAt: new Date(),
      }));

      return {
        leads,
        total: response.data.paging?.total || leads.length,
      };
    } catch (error) {
      console.error('[LinkedIn Audience] Error fetching Sales Navigator leads:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403 || error.response?.status === 404) {
          console.log('[LinkedIn Audience] Sales Navigator API requires special permissions, using mock data');
          return this.getMockSalesNavigatorLeads(options);
        }
      }
      throw error;
    }
  }

  /**
   * Company Page - Extract employees from company page
   */
  async getCompanyEmployees(
    linkedinUserId: string,
    options: CompanyPageDto,
  ): Promise<{ leads: Lead[]; total: number }> {
    try {
      const accessToken = await this.oauthService.getValidAccessToken(linkedinUserId);

      // Extract company ID from URL
      const companyId = this.extractCompanyIdFromUrl(options.companyUrl);
      if (!companyId) {
        throw new BadRequestException('Invalid LinkedIn company page URL');
      }

      console.log(`[LinkedIn Audience] Fetching employees from company: ${companyId}`);

      // Get company employees
      const response = await this.apiClient.get(`/companies/${companyId}/employees`, {
        params: {
          count: Math.min(options.limit || 1000, 1000),
          title: options.jobTitle,
        },
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      });

      const leads: Lead[] = (response.data.elements || []).map((employee: any) => ({
        id: employee.id || this.generateId(),
        firstName: employee.firstName,
        lastName: employee.lastName,
        fullName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
        headline: employee.headline,
        profileUrl: employee.profileUrl,
        company: options.companyUrl, // Use the company from URL
        jobTitle: employee.title || options.jobTitle,
        location: employee.location,
        linkedinId: employee.id,
        source: 'companyPage',
        sourceData: options,
        createdAt: new Date(),
      }));

      // Filter by department if provided
      let filteredLeads = leads;
      if (options.department) {
        filteredLeads = leads.filter(lead =>
          lead.jobTitle?.toLowerCase().includes(options.department!.toLowerCase())
        );
      }

      return {
        leads: filteredLeads,
        total: filteredLeads.length,
      };
    } catch (error) {
      console.error('[LinkedIn Audience] Error fetching company employees:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new UnauthorizedException('LinkedIn access token expired or invalid');
        }
        if (error.response?.status === 403 || error.response?.status === 404) {
          console.log('[LinkedIn Audience] Company employees API requires additional permissions, using mock data');
          return this.getMockCompanyEmployees(options);
        }
      }
      throw error;
    }
  }

  // Helper methods
  private extractPostIdFromUrl(url: string): string | null {
    const match = url.match(/activity-(\d+)/) || url.match(/\/posts\/([^\/]+)/);
    return match ? match[1] : null;
  }

  private extractCompanyIdFromUrl(url: string): string | null {
    const match = url.match(/company\/(\d+)/) || url.match(/\/company\/([^\/\?]+)/);
    return match ? match[1] : null;
  }

  private generateId(): string {
    return `lead_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  // Mock data methods for fallback
  private getMockSearchResults(options: LinkedInSearchDto): { leads: Lead[]; total: number } {
    const leads: Lead[] = Array.from({ length: Math.min(options.limit || 10, 10) }, (_, i) => ({
      id: this.generateId(),
      firstName: `John${i}`,
      lastName: `Doe${i}`,
      fullName: `John${i} Doe${i}`,
      headline: `Software Engineer at ${options.company || 'Tech Company'}`,
      profileUrl: `https://www.linkedin.com/in/johndoe${i}`,
      company: options.company || 'Tech Company',
      jobTitle: options.jobTitle || 'Software Engineer',
      location: options.location || 'San Francisco, CA',
      source: 'linkedinSearch',
      sourceData: options,
      createdAt: new Date(),
    }));

    return { leads, total: leads.length };
  }

  private getMockConnections(options: FirstDegreeConnectionsDto): { leads: Lead[]; total: number } {
    const leads: Lead[] = Array.from({ length: Math.min(options.limit || 20, 20) }, (_, i) => ({
      id: this.generateId(),
      firstName: `Connection${i}`,
      lastName: `User${i}`,
      fullName: `Connection${i} User${i}`,
      headline: 'Professional Network Connection',
      profileUrl: `https://www.linkedin.com/in/connection${i}`,
      source: 'firstDegree',
      sourceData: options,
      createdAt: new Date(),
    }));

    return { leads, total: leads.length };
  }

  private getMockPostLeads(options: PostsSourceDto): { leads: Lead[]; total: number } {
    const leads: Lead[] = Array.from({ length: Math.min(options.limit || 15, 15) }, (_, i) => ({
      id: this.generateId(),
      firstName: `Engager${i}`,
      lastName: `Person${i}`,
      fullName: `Engager${i} Person${i}`,
      profileUrl: `https://www.linkedin.com/in/engager${i}`,
      source: 'posts',
      sourceData: options,
      createdAt: new Date(),
    }));

    return { leads, total: leads.length };
  }

  private getMockSalesNavigatorLeads(options: SalesNavigatorDto): { leads: Lead[]; total: number } {
    const leads: Lead[] = Array.from({ length: Math.min(options.limit || 25, 25) }, (_, i) => ({
      id: this.generateId(),
      firstName: `Lead${i}`,
      lastName: `Prospect${i}`,
      fullName: `Lead${i} Prospect${i}`,
      headline: 'Sales Navigator Lead',
      profileUrl: `https://www.linkedin.com/in/lead${i}`,
      source: 'salesNavigator',
      sourceData: options,
      createdAt: new Date(),
    }));

    return { leads, total: leads.length };
  }

  private getMockCompanyEmployees(options: CompanyPageDto): { leads: Lead[]; total: number } {
    const leads: Lead[] = Array.from({ length: Math.min(options.limit || 30, 30) }, (_, i) => ({
      id: this.generateId(),
      firstName: `Employee${i}`,
      lastName: `Staff${i}`,
      fullName: `Employee${i} Staff${i}`,
      headline: options.jobTitle || 'Company Employee',
      profileUrl: `https://www.linkedin.com/in/employee${i}`,
      company: options.companyUrl,
      jobTitle: options.jobTitle || 'Employee',
      source: 'companyPage',
      sourceData: options,
      createdAt: new Date(),
    }));

    return { leads, total: leads.length };
  }
}

