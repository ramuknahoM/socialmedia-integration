import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as mysql from 'mysql2/promise';

@Injectable()
export class LineMasterDatabaseService implements OnModuleInit {
  private readonly logger = new Logger(LineMasterDatabaseService.name);
  private pool: mysql.Pool;
  private readonly masterDbName = 'line_master';

  constructor() {
    // Initialize connection pool for LINE master database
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

    this.logger.log('🔌 LINE Master Database Service initialized');
  }

  async onModuleInit() {
    await this.ensureMasterDatabase();
  }

  /**
   * Ensures LINE master database exists and is initialized
   */
  async ensureMasterDatabase(): Promise<void> {
    try {
      this.logger.log('🔍 Checking LINE master database existence...');

      // Create database if it doesn't exist
      await this.pool.query(
        `CREATE DATABASE IF NOT EXISTS \`${this.masterDbName}\` 
         CHARACTER SET utf8mb4 
         COLLATE utf8mb4_general_ci`,
      );

      this.logger.log(`✅ LINE master database '${this.masterDbName}' ensured`);

      // Switch to master database
      await this.pool.query(`USE \`${this.masterDbName}\``);

      // Create master_clients table for LINE
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS master_clients (
          id CHAR(36) PRIMARY KEY,
          display_name VARCHAR(255) NOT NULL,
          phone_number VARCHAR(255) NULL,
          user_id VARCHAR(255),
          client_db VARCHAR(255) NOT NULL UNIQUE,
          status VARCHAR(20) DEFAULT 'active',
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP 
            ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_phone (phone_number),
          INDEX idx_user_id (user_id),
          INDEX idx_status (status)
        )
      `);

      // Alter existing table to make phone_number nullable (if table already exists with NOT NULL)
      try {
        // Check if table exists and has phone_number column with NOT NULL constraint
        const [columns] = await this.pool.query(`
          SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_TYPE
          FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = ? 
          AND TABLE_NAME = 'master_clients'
          AND COLUMN_NAME = 'phone_number'
        `, [this.masterDbName]);
        
        const columnInfo = columns as any[];
        if (columnInfo.length > 0 && columnInfo[0].IS_NULLABLE === 'NO') {
          // Column exists and is NOT NULL, alter it
          await this.pool.query(`
            ALTER TABLE \`${this.masterDbName}\`.master_clients 
            MODIFY COLUMN phone_number VARCHAR(255) NULL
          `);
          this.logger.log('✅ Updated phone_number column to allow NULL');
        }
      } catch (error: any) {
        // Ignore errors - column might not exist or already nullable
        this.logger.debug('Phone number column check:', error.message);
      }

      this.logger.log('✅ master_clients table ensured');

      // Create master_audit_logs table
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS master_audit_logs (
          id CHAR(36) PRIMARY KEY,
          client_identifier VARCHAR(255),
          event_type VARCHAR(100),
          event_data JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_event_type (event_type),
          INDEX idx_created_at (created_at)
        )
      `);

      this.logger.log('✅ master_audit_logs table ensured');
      this.logger.log('🎉 LINE master database initialization complete');
    } catch (error) {
      this.logger.error('❌ Error ensuring LINE master database:', error);
      throw error;
    }
  }

  /**
   * Get connection pool for LINE master database
   */
  getPool(): mysql.Pool {
    return this.pool;
  }

  /**
   * Get LINE master database name
   */
  getMasterDbName(): string {
    return this.masterDbName;
  }

  /**
   * Check if client exists in LINE master database
   */
  async clientExists(identifier: string, byUserId: boolean = false): Promise<boolean> {
    try {
      const field = byUserId ? 'user_id' : 'phone_number';
      const [rows] = await this.pool.query(
        `SELECT COUNT(*) as count FROM \`${this.masterDbName}\`.master_clients 
         WHERE ${field} = ? AND status != 'deleted'`,
        [identifier],
      );

      const result = rows as any[];
      return result[0]?.count > 0;
    } catch (error) {
      this.logger.error(`❌ Error checking client existence for ${identifier}:`, error);
      throw error;
    }
  }

  /**
   * Get client by phone number
   */
  async getClientByPhone(phoneNumber: string): Promise<any> {
    try {
      const [rows] = await this.pool.query(
        `SELECT * FROM \`${this.masterDbName}\`.master_clients 
         WHERE phone_number = ? AND status != 'deleted' 
         LIMIT 1`,
        [phoneNumber],
      );

      const result = rows as any[];
      return result.length > 0 ? result[0] : null;
    } catch (error) {
      this.logger.error(`❌ Error getting client for phone ${phoneNumber}:`, error);
      throw error;
    }
  }

  /**
   * Get client by User ID
   */
  async getClientByUserId(userId: string): Promise<any> {
    try {
      const [rows] = await this.pool.query(
        `SELECT * FROM \`${this.masterDbName}\`.master_clients 
         WHERE user_id = ? AND status != 'deleted' 
         LIMIT 1`,
        [userId],
      );

      const result = rows as any[];
      return result.length > 0 ? result[0] : null;
    } catch (error) {
      this.logger.error(`❌ Error getting client for User ID ${userId}:`, error);
      throw error;
    }
  }

  /**
   * Create or update client in LINE master database
   */
  async createOrUpdateClient(
    identifier: string,
    displayName?: string,
    metadata?: any,
    userId?: string,
    isUserId: boolean = false,
  ): Promise<any> {
    try {
      let phoneNumber: string | null = null;
      let lineUserId: string | null = null;

      if (isUserId) {
        // Identifier is a LINE User ID
        lineUserId = identifier;
        phoneNumber = metadata?.phone_number || metadata?.phone || null;
      } else {
        // Identifier is a phone number
        phoneNumber = identifier || null;
        lineUserId = userId || metadata?.user_id || metadata?.userId || null;
      }
      
      // Ensure phoneNumber is null (not empty string) if not provided
      if (phoneNumber === '' || phoneNumber === undefined) {
        phoneNumber = null;
      }
      
      // Ensure lineUserId is null if not provided
      if (lineUserId === '' || lineUserId === undefined) {
        lineUserId = null;
      }

      // Generate client database name
      // Ensure we have at least one identifier (User ID takes precedence)
      const dbIdentifier = lineUserId || phoneNumber;
      if (!dbIdentifier) {
        throw new Error('Cannot create LINE client: both user_id and phone_number are missing');
      }
      const clientDb = this.generateClientDbName(dbIdentifier);
      const clientId = this.generateUUID();

      this.logger.log(`📝 Creating/updating LINE client: ${phoneNumber || 'N/A'} / ${lineUserId || 'N/A'} -> ${clientDb}`);

      // Check if client already exists (by User ID or phone number)
      let existingClient: any = null;
      if (lineUserId) {
        existingClient = await this.getClientByUserId(lineUserId);
      }
      if (!existingClient && phoneNumber) {
        existingClient = await this.getClientByPhone(phoneNumber);
      }

      if (existingClient) {
        // Update existing client
        const updateFields: string[] = [];
        const updateValues: any[] = [];

        if (displayName) {
          updateFields.push('display_name = ?');
          updateValues.push(displayName);
        }
        if (lineUserId && !existingClient.user_id) {
          updateFields.push('user_id = ?');
          updateValues.push(lineUserId);
        }
        if (phoneNumber && !existingClient.phone_number) {
          updateFields.push('phone_number = ?');
          updateValues.push(phoneNumber);
        }
        if (metadata) {
          updateFields.push('metadata = ?');
          const existingMetadata = existingClient.metadata 
            ? (typeof existingClient.metadata === 'string' ? JSON.parse(existingClient.metadata) : existingClient.metadata)
            : {};
          updateValues.push(JSON.stringify({ ...existingMetadata, ...metadata }));
        }
        updateFields.push('status = ?');
        updateValues.push('active');
        updateFields.push('updated_at = CURRENT_TIMESTAMP');
        updateValues.push(lineUserId || phoneNumber);

        await this.pool.query(
          `UPDATE \`${this.masterDbName}\`.master_clients 
           SET ${updateFields.join(', ')}
           WHERE ${lineUserId ? 'user_id = ?' : 'phone_number = ?'}`,
          [...updateValues],
        );

        this.logger.log(`✅ Updated existing LINE client: ${lineUserId || phoneNumber}`);
        if (lineUserId) {
          return await this.getClientByUserId(lineUserId);
        } else if (phoneNumber) {
          return await this.getClientByPhone(phoneNumber);
        } else {
          throw new Error('No valid identifier (userId or phoneNumber) to fetch the client.');
        }
      } else {
        // Create new client
        // Use User ID as display name if available, otherwise use phone number or 'Unknown'
        const finalDisplayName = displayName || lineUserId || phoneNumber || 'Unknown';
        
        await this.pool.query(
          `INSERT INTO \`${this.masterDbName}\`.master_clients 
           (id, display_name, phone_number, user_id, client_db, status, metadata)
           VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          [
            clientId,
            finalDisplayName,
            phoneNumber, // Already null if not provided
            lineUserId, // Already null if not provided
            clientDb,
            JSON.stringify(metadata || {}),
          ],
        );

        this.logger.log(`✅ Created new LINE client: ${phoneNumber || 'N/A'} / ${lineUserId || 'N/A'} -> ${clientDb}`);

        // Log audit event
        await this.logAuditEvent((lineUserId || phoneNumber) ?? '', 'client_created', {
          clientId,
          clientDb,
          phoneNumber,
          userId: lineUserId,
          displayName: displayName || phoneNumber || lineUserId,
        });

        // Ensure we're not passing null to functions that expect string
        if (lineUserId) {
          return await this.getClientByUserId(lineUserId);
        } else if (phoneNumber) {
          return await this.getClientByPhone(phoneNumber);
        } else {
          throw new Error('No valid identifier (userId or phoneNumber) to fetch the client.');
        }
      }
    } catch (error) {
      this.logger.error(`❌ Error creating/updating LINE client:`, error);
      throw error;
    }
  }

  /**
   * Log audit event
   */
  async logAuditEvent(
    clientIdentifier: string,
    eventType: string,
    eventData: any,
  ): Promise<void> {
    try {
      const auditId = this.generateUUID();
      await this.pool.query(
        `INSERT INTO \`${this.masterDbName}\`.master_audit_logs (id, client_identifier, event_type, event_data)
         VALUES (?, ?, ?, ?)`,
        [auditId, clientIdentifier, eventType, JSON.stringify(eventData)],
      );

      this.logger.debug(`📋 Audit log: ${eventType} for ${clientIdentifier}`);
    } catch (error) {
      this.logger.error(`❌ Error logging audit event:`, error);
      // Don't throw - audit logging failures shouldn't break the flow
    }
  }

  /**
   * Generate client database name from identifier
   * Format: line_client_<normalized_identifier>
   * Examples:
   * - User ID: line_client_U1234567890abcdef
   * - Phone: line_client_7418288117
   */
  generateClientDbName(identifier: string): string {
    if (!identifier) return 'line_client_unknown';
    
    // Normalize: remove special characters, keep alphanumeric
    let normalized = identifier.replace(/[^a-zA-Z0-9]/g, '');
    
    // Limit length to avoid database name length issues
    normalized = normalized.substring(0, 50);
    
    return `line_client_${normalized}`;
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
    this.logger.log('🔌 LINE master database connections closed');
  }
}

