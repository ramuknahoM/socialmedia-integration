import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as mysql from 'mysql2/promise';

@Injectable()
export class MasterDatabaseService implements OnModuleInit {
  private readonly logger = new Logger(MasterDatabaseService.name);
  private pool: mysql.Pool;
  private readonly masterDbName = 'whatsapp_master';

  constructor() {
    // Initialize connection pool for master database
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

    this.logger.log('🔌 Master Database Service initialized');
  }

  async onModuleInit() {
    await this.ensureMasterDatabase();
  }

  /**
   * Ensures master database exists and is initialized
   */
  async ensureMasterDatabase(): Promise<void> {
    try {
      this.logger.log('🔍 Checking master database existence...');

      // Create database if it doesn't exist
      await this.pool.query(
        `CREATE DATABASE IF NOT EXISTS \`${this.masterDbName}\` 
         CHARACTER SET utf8mb4 
         COLLATE utf8mb4_general_ci`,
      );

      this.logger.log(`✅ Master database '${this.masterDbName}' ensured`);

      // Switch to master database
      await this.pool.query(`USE \`${this.masterDbName}\``);

      // Create master_clients table
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS master_clients (
          id CHAR(36) PRIMARY KEY,
          display_name VARCHAR(255) NOT NULL,
          phone_number VARCHAR(255) NOT NULL,
          client_db VARCHAR(255) NOT NULL UNIQUE,
          platform_type VARCHAR(50) DEFAULT 'whatsapp',
          status VARCHAR(20) DEFAULT 'active',
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP 
            ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_platform_client (platform_type, phone_number)
        )
      `);

      // Add platform_type column if it doesn't exist (for existing databases)
      try {
        await this.pool.query(`
          ALTER TABLE \`${this.masterDbName}\`.master_clients 
          ADD COLUMN platform_type VARCHAR(50) DEFAULT 'whatsapp'
        `);
        this.logger.log('✅ Added platform_type column to master_clients');
      } catch (error: any) {
        if (!error.message?.includes('Duplicate column name')) {
          this.logger.warn('⚠️  Could not add platform_type column:', error.message);
        }
      }

      // Add unique index if it doesn't exist
      try {
        await this.pool.query(`
          CREATE UNIQUE INDEX uk_platform_client 
          ON \`${this.masterDbName}\`.master_clients (platform_type, phone_number)
        `);
        this.logger.log('✅ Created platform_type + phone_number unique index');
      } catch (error: any) {
        if (!error.message?.includes('Duplicate key name')) {
          this.logger.warn('⚠️  Could not create unique index:', error.message);
        }
      }

      this.logger.log('✅ master_clients table ensured');

      // Create master_audit_logs table
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS master_audit_logs (
          id CHAR(36) PRIMARY KEY,
          client_phone VARCHAR(32),
          event_type VARCHAR(100),
          event_data JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      this.logger.log('✅ master_audit_logs table ensured');
      this.logger.log('🎉 Master database initialization complete');
    } catch (error) {
      this.logger.error('❌ Error ensuring master database:', error);
      throw error;
    }
  }

  /**
   * Get connection pool for master database
   */
  getPool(): mysql.Pool {
    return this.pool;
  }

  /**
   * Get master database name
   */
  getMasterDbName(): string {
    return this.masterDbName;
  }

  /**
   * Check if client exists in master database
   */
  async clientExists(phoneNumber: string, platformType: string = 'whatsapp'): Promise<boolean> {
    try {
      const [rows] = await this.pool.query(
        `SELECT COUNT(*) as count FROM \`${this.masterDbName}\`.master_clients 
         WHERE phone_number = ? AND platform_type = ? AND status != 'deleted'`,
        [phoneNumber, platformType],
      );

      const result = rows as any[];
      return result[0]?.count > 0;
    } catch (error) {
      this.logger.error(`❌ Error checking client existence for ${phoneNumber}:`, error);
      throw error;
    }
  }

  /**
   * Get client by phone number and platform
   */
  async getClientByPhone(phoneNumber: string, platformType: string = 'whatsapp'): Promise<any> {
    try {
      const [rows] = await this.pool.query(
        `SELECT * FROM \`${this.masterDbName}\`.master_clients 
         WHERE phone_number = ? AND platform_type = ? AND status != 'deleted' 
         LIMIT 1`,
        [phoneNumber, platformType],
      );

      const result = rows as any[];
      return result.length > 0 ? result[0] : null;
    } catch (error) {
      this.logger.error(`❌ Error getting client for ${phoneNumber}:`, error);
      throw error;
    }
  }

  /**
   * Create or update client in master database
   */
  async createOrUpdateClient(
    phoneNumber: string,
    displayName?: string,
    metadata?: any,
    platformType: string = 'whatsapp',
  ): Promise<any> {
    try {
      const clientDb = this.generateClientDbName(phoneNumber, platformType);
      const clientId = this.generateUUID();

      this.logger.log(`📝 Creating/updating client: ${phoneNumber} (${platformType}) -> ${clientDb}`);

      // Check if client already exists
      const existingClient = await this.getClientByPhone(phoneNumber, platformType);

      if (existingClient) {
        // Update existing client
        await this.pool.query(
          `UPDATE \`${this.masterDbName}\`.master_clients 
           SET display_name = ?, 
               metadata = ?,
               status = 'active',
               updated_at = CURRENT_TIMESTAMP
           WHERE phone_number = ? AND platform_type = ?`,
          [
            displayName || existingClient.display_name,
            JSON.stringify(metadata || existingClient.metadata),
            phoneNumber,
            platformType,
          ],
        );

        this.logger.log(`✅ Updated existing client: ${phoneNumber} (${platformType})`);
        return await this.getClientByPhone(phoneNumber, platformType);
      } else {
        // Create new client
        await this.pool.query(
          `INSERT INTO \`${this.masterDbName}\`.master_clients 
           (id, display_name, phone_number, client_db, platform_type, status, metadata)
           VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          [
            clientId,
            displayName || phoneNumber,
            phoneNumber,
            clientDb,
            platformType,
            JSON.stringify(metadata || {}),
          ],
        );

        this.logger.log(`✅ Created new client: ${phoneNumber} (${platformType}) -> ${clientDb}`);

        // Log audit event
        await this.logAuditEvent(phoneNumber, 'client_created', {
          clientId,
          clientDb,
          platformType,
          displayName: displayName || phoneNumber,
        });

        return await this.getClientByPhone(phoneNumber, platformType);
      }
    } catch (error) {
      this.logger.error(`❌ Error creating/updating client for ${phoneNumber}:`, error);
      throw error;
    }
  }

  /**
   * Log audit event
   */
  async logAuditEvent(
    clientPhone: string,
    eventType: string,
    eventData: any,
  ): Promise<void> {
    try {
      const auditId = this.generateUUID();
      await this.pool.query(
        `INSERT INTO \`${this.masterDbName}\`.master_audit_logs (id, client_phone, event_type, event_data)
         VALUES (?, ?, ?, ?)`,
        [auditId, clientPhone, eventType, JSON.stringify(eventData)],
      );

      this.logger.debug(`📋 Audit log: ${eventType} for ${clientPhone}`);
    } catch (error) {
      this.logger.error(`❌ Error logging audit event:`, error);
      // Don't throw - audit logging failures shouldn't break the flow
    }
  }

  /**
   * Generate client database name from identifier and platform
   * Format: <platform>_client_<normalized_identifier>
   * Examples:
   * - WhatsApp: whatsapp_client_917418288117
   * - LINE: line_client_U1234567890abcdef
   * - LinkedIn: linkedin_client_123456789
   */
  generateClientDbName(identifier: string, platformType: string = 'whatsapp'): string {
    let normalized: string;
    
    if (platformType === 'whatsapp') {
      // Remove all non-digit characters for phone numbers
      normalized = identifier.replace(/\D/g, '');
    } else if (platformType === 'line') {
      // For LINE, use alphanumeric only, max 32 chars
      normalized = identifier.replace(/[^a-zA-Z0-9]/g, '').substring(0, 32);
    } else if (platformType === 'linkedin') {
      // For LinkedIn, use alphanumeric only
      normalized = identifier.replace(/[^a-zA-Z0-9]/g, '').substring(0, 32);
    } else {
      // Default: alphanumeric only
      normalized = identifier.replace(/[^a-zA-Z0-9]/g, '').substring(0, 32);
    }
    
    return `${platformType}_client_${normalized}`;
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

  /**
   * Close all connections
   */
  async onModuleDestroy() {
    await this.pool.end();
    this.logger.log('🔌 Master database connections closed');
  }
}

