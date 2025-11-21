import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as mysql from 'mysql2/promise';

/**
 * LinkedIn Database Service
 * Manages LinkedIn-specific master database and tables
 * Separate from WhatsApp master database for better isolation
 */
@Injectable()
export class LinkedInDatabaseService implements OnModuleInit {
  private readonly logger = new Logger(LinkedInDatabaseService.name);
  private pool: mysql.Pool;
  private readonly masterDbName = process.env.LINKEDIN_DB_NAME || 'linkedin_master';

  constructor() {
    // Initialize connection pool for LinkedIn master database
    this.pool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '3306', 10),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      charset: 'utf8mb4', // Support emojis and special characters
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });

    console.log('[LinkedIn Database] Service initialized');
    this.logger.log('[LinkedIn Database] Service initialized');
  }

  async onModuleInit() {
    await this.ensureMasterDatabase();
  }

  /**
   * Ensures LinkedIn master database exists and is initialized
   */
  private async ensureMasterDatabase(): Promise<void> {
    try {
      console.log('[LinkedIn Database] Checking master database existence...');
      this.logger.log('[LinkedIn Database] Checking master database existence...');

      // Create database if it doesn't exist
      await this.pool.query(
        `CREATE DATABASE IF NOT EXISTS \`${this.masterDbName}\` 
         CHARACTER SET utf8mb4 
         COLLATE utf8mb4_general_ci`,
      );

      console.log(`[LinkedIn Database] Master database '${this.masterDbName}' ensured`);
      this.logger.log(`[LinkedIn Database] Master database '${this.masterDbName}' ensured`);

      // Switch to LinkedIn master database
      await this.pool.query(`USE \`${this.masterDbName}\``);

      // Create linkedin_tokens table
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS linkedin_tokens (
          id CHAR(36) PRIMARY KEY,
          linkedin_user_id VARCHAR(255) NOT NULL UNIQUE,
          access_token TEXT NOT NULL,
          refresh_token TEXT,
          expires_at DATETIME NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP 
            ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_linkedin_user_id (linkedin_user_id),
          INDEX idx_expires_at (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
      `);

      console.log('[LinkedIn Database] linkedin_tokens table ensured');
      this.logger.log('[LinkedIn Database] linkedin_tokens table ensured');
      console.log('[LinkedIn Database] Master database initialization complete');
      this.logger.log('[LinkedIn Database] Master database initialization complete');
    } catch (error) {
      console.error('[LinkedIn Database] Error ensuring master database:', error);
      this.logger.error('[LinkedIn Database] Error ensuring master database:', error);
      throw error;
    }
  }

  /**
   * Get connection pool for LinkedIn master database
   */
  getPool(): mysql.Pool {
    return this.pool;
  }

  /**
   * Get LinkedIn master database name
   */
  getMasterDbName(): string {
    return this.masterDbName;
  }

  /**
   * Close all connections
   */
  async onModuleDestroy() {
    await this.pool.end();
    console.log('[LinkedIn Database] Connections closed');
    this.logger.log('[LinkedIn Database] Connections closed');
  }
}

