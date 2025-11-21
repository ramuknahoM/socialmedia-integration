import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { LinkedInDatabaseService } from './linkedin-database.service';
import * as mysql from 'mysql2/promise';

export interface LinkedInTokenData {
  id?: string;
  linkedin_user_id: string;
  access_token: string;
  refresh_token?: string;
  expires_at: Date;
  created_at?: Date;
  updated_at?: Date;
}

@Injectable()
export class LinkedInTokenService implements OnModuleInit {
  private readonly logger = new Logger(LinkedInTokenService.name);
  private readonly tableName = 'linkedin_tokens';

  constructor(private readonly linkedinDbService: LinkedInDatabaseService) {}

  async onModuleInit() {
    // Table is created automatically by LinkedInDatabaseService
    // Just verify we can access it
    console.log('[LinkedIn Token] Service initialized - table managed by LinkedInDatabaseService');
    this.logger.log('[LinkedIn Token] Service initialized');
  }

  /**
   * Store or update LinkedIn tokens
   */
  async saveTokens(tokenData: LinkedInTokenData): Promise<LinkedInTokenData> {
    try {
      const pool = this.linkedinDbService.getPool();
      const masterDbName = this.linkedinDbService.getMasterDbName();

      await pool.query(`USE \`${masterDbName}\``);

      const tokenId = tokenData.id || this.generateUUID();
      const expiresAt = tokenData.expires_at instanceof Date 
        ? tokenData.expires_at 
        : new Date(tokenData.expires_at);

      // Check if token exists for this user
      const [existing] = await pool.query(
        `SELECT id FROM \`${masterDbName}\`.\`${this.tableName}\` 
         WHERE linkedin_user_id = ?`,
        [tokenData.linkedin_user_id],
      );

      const existingRows = existing as any[];

      if (existingRows.length > 0) {
        // Update existing token
        await pool.query(
          `UPDATE \`${masterDbName}\`.\`${this.tableName}\`
           SET access_token = ?,
               refresh_token = ?,
               expires_at = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE linkedin_user_id = ?`,
          [
            tokenData.access_token,
            tokenData.refresh_token || null,
            expiresAt,
            tokenData.linkedin_user_id,
          ],
        );

        console.log(`[LinkedIn Token] Updated tokens for user: ${tokenData.linkedin_user_id}`);
        this.logger.log(`[LinkedIn Token] Updated tokens for LinkedIn user: ${tokenData.linkedin_user_id}`);
      } else {
        // Insert new token
        await pool.query(
          `INSERT INTO \`${masterDbName}\`.\`${this.tableName}\`
           (id, linkedin_user_id, access_token, refresh_token, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
          [
            tokenId,
            tokenData.linkedin_user_id,
            tokenData.access_token,
            tokenData.refresh_token || null,
            expiresAt,
          ],
        );

        console.log(`[LinkedIn Token] Stored new tokens for user: ${tokenData.linkedin_user_id}`);
        this.logger.log(`[LinkedIn Token] Stored tokens for LinkedIn user: ${tokenData.linkedin_user_id}`);
      }

      const savedToken = await this.getTokensByUserId(tokenData.linkedin_user_id);
      if (!savedToken) {
        throw new Error('[LinkedIn Token] Failed to retrieve just-saved tokens');
      }
      return savedToken;
    } catch (error) {
      console.error('[LinkedIn Token] Error saving tokens:', error);
      this.logger.error('[LinkedIn Token] Error saving tokens:', error);
      throw error;
    }
  }

  /**
   * Get tokens by LinkedIn user ID
   */
  async getTokensByUserId(linkedinUserId: string): Promise<LinkedInTokenData | null> {
    try {
      const pool = this.linkedinDbService.getPool();
      const masterDbName = this.linkedinDbService.getMasterDbName();

      await pool.query(`USE \`${masterDbName}\``);

      const [rows] = await pool.query(
        `SELECT * FROM \`${masterDbName}\`.\`${this.tableName}\`
         WHERE linkedin_user_id = ?
         LIMIT 1`,
        [linkedinUserId],
      );

      const result = rows as any[];
      if (result.length === 0) {
        return null;
      }

      const row = result[0];
      return {
        id: row.id,
        linkedin_user_id: row.linkedin_user_id,
        access_token: row.access_token,
        refresh_token: row.refresh_token,
        expires_at: new Date(row.expires_at),
        created_at: row.created_at ? new Date(row.created_at) : undefined,
        updated_at: row.updated_at ? new Date(row.updated_at) : undefined,
      };
    } catch (error) {
      console.error('[LinkedIn Token] Error getting tokens:', error);
      this.logger.error('[LinkedIn Token] Error getting tokens:', error);
      throw error;
    }
  }

  /**
   * Check if token is expired
   */
  isTokenExpired(tokenData: LinkedInTokenData): boolean {
    const expiresAt = tokenData.expires_at instanceof Date 
      ? tokenData.expires_at 
      : new Date(tokenData.expires_at);
    
    // Consider token expired if it expires within 5 minutes
    const bufferTime = 5 * 60 * 1000; // 5 minutes in milliseconds
    return expiresAt.getTime() - Date.now() < bufferTime;
  }

  /**
   * Delete tokens for a user
   */
  async deleteTokens(linkedinUserId: string): Promise<void> {
    try {
      const pool = this.linkedinDbService.getPool();
      const masterDbName = this.linkedinDbService.getMasterDbName();

      await pool.query(`USE \`${masterDbName}\``);

      await pool.query(
        `DELETE FROM \`${masterDbName}\`.\`${this.tableName}\`
         WHERE linkedin_user_id = ?`,
        [linkedinUserId],
      );

      console.log(`[LinkedIn Token] Deleted tokens for user: ${linkedinUserId}`);
      this.logger.log(`[LinkedIn Token] Deleted tokens for LinkedIn user: ${linkedinUserId}`);
    } catch (error) {
      console.error('[LinkedIn Token] Error deleting tokens:', error);
      this.logger.error('[LinkedIn Token] Error deleting tokens:', error);
      throw error;
    }
  }

  /**
   * Generate UUID v4
   */
  private generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}

