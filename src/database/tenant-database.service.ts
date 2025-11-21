import { Injectable, Logger } from '@nestjs/common';
import * as mysql from 'mysql2/promise';
import { MasterDatabaseService } from './master-database.service';
import { LineMasterDatabaseService } from './line-master-database.service';
import { readFileSync } from 'fs';
import { join } from 'path';

@Injectable()
export class TenantDatabaseService {
  private readonly logger = new Logger(TenantDatabaseService.name);
  private pools: Map<string, mysql.Pool> = new Map();
  private readonly basePool: mysql.Pool;

  constructor(
    private masterDbService: MasterDatabaseService,
    private lineMasterDbService: LineMasterDatabaseService,
  ) {
    // Initialize base connection pool (without database)
    this.basePool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '3306', 10),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      charset: 'utf8mb4', // Support emojis and special characters
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });

    this.logger.log('🔌 Tenant Database Service initialized');
  }

  /**
   * Get or create connection pool for a client database
   */
  async getClientPool(clientDbName: string): Promise<mysql.Pool> {
    if (this.pools.has(clientDbName)) {
      return this.pools.get(clientDbName)!;
    }

    // Create new pool for this client database
    const pool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '3306', 10),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: clientDbName,
      charset: 'utf8mb4', // Support emojis and special characters
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });

    this.pools.set(clientDbName, pool);
    this.logger.log(`✅ Created connection pool for database: ${clientDbName}`);

    return pool;
  }

  /**
   * Ensure client database exists and is initialized
   */
  async ensureClientDatabase(
    identifier: string,
    platformType: string = 'whatsapp',
    displayName?: string,
    metadata?: any,
  ): Promise<string> {
    try {
      // Get or create client in master DB
      const client = await this.masterDbService.createOrUpdateClient(
        identifier,
        displayName,
        metadata,
        platformType,
      );
      const clientDbName = client.client_db;

      this.logger.log(`🔍 Ensuring client database: ${clientDbName} (${platformType})`);

      // Check if database exists
      const [databases] = await this.basePool.query(
        `SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA 
         WHERE SCHEMA_NAME = ?`,
        [clientDbName],
      );

      const dbList = databases as any[];

      if (dbList.length === 0) {
        // Create database
        this.logger.log(`📦 Creating database: ${clientDbName}`);
        await this.basePool.query(
          `CREATE DATABASE IF NOT EXISTS \`${clientDbName}\`
           CHARACTER SET utf8mb4
           COLLATE utf8mb4_general_ci`,
        );

        // Get pool for the new database
        const pool = await this.getClientPool(clientDbName);

        // Create schema
        await this.createClientSchema(pool);

        this.logger.log(`✅ Client database '${clientDbName}' created and initialized`);
      } else {
        this.logger.log(`✅ Client database '${clientDbName}' already exists`);
      }

      return clientDbName;
    } catch (error) {
      this.logger.error(`❌ Error ensuring client database for ${identifier}:`, error);
      throw error;
    }
  }

  /**
   * Create client database schema
   */
  private async createClientSchema(pool: mysql.Pool): Promise<void> {
    try {
      this.logger.log('📋 Creating client database schema...');

      // Create clients table
      await pool.query(`
        CREATE TABLE IF NOT EXISTS clients (
          id CHAR(36) PRIMARY KEY,
          phone_number VARCHAR(255) NOT NULL,
          display_name VARCHAR(255),
          status VARCHAR(20) DEFAULT 'active',
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP 
            ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uk_client_phone (phone_number)
        )
      `);
      
      // Migrate existing phone_number column if it's VARCHAR(32) (for LINE User IDs support)
      await this.migrateClientSchema(pool);

      // Create conversations table
      await pool.query(`
        CREATE TABLE IF NOT EXISTS conversations (
          id CHAR(36) PRIMARY KEY,
          client_id CHAR(36) NOT NULL,
          last_message_id CHAR(36),
          last_message_at TIMESTAMP,
          message_count INT DEFAULT 0,
          unread_count INT DEFAULT 0,
          status VARCHAR(20) DEFAULT 'active',
          -- Chatbot flow state tracking
          conversation_state VARCHAR(50) DEFAULT 'initial_menu',
          selected_mode VARCHAR(20) DEFAULT NULL,
          selected_time_slot VARCHAR(255) DEFAULT NULL,
          user_query TEXT DEFAULT NULL,
          current_product_id CHAR(36) DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP 
            ON UPDATE CURRENT_TIMESTAMP,
          INDEX (client_id),
          INDEX (conversation_state)
        )
      `);

      // Create messages table with all Twilio webhook fields
      await pool.query(`
        CREATE TABLE IF NOT EXISTS messages (
          id CHAR(36) PRIMARY KEY,
          conversation_id CHAR(36) NOT NULL,
          client_id CHAR(36) NOT NULL,
          direction ENUM('inbound','outbound') NOT NULL,
          message_type VARCHAR(50) DEFAULT 'text',
          body TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          
          -- Twilio Message Identifiers
          provider_message_id VARCHAR(255),
          sms_message_sid VARCHAR(255),
          sms_sid VARCHAR(255),
          message_sid VARCHAR(255),
          account_sid VARCHAR(255),
          
          -- Phone Numbers
          from_number VARCHAR(255) NOT NULL,
          to_number VARCHAR(255) NOT NULL,
          wa_id VARCHAR(32),
          
          -- User Information
          profile_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          
          -- Message Details
          provider_status VARCHAR(50),
          template_name VARCHAR(255),
          error_message TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          num_media INT DEFAULT 0,
          num_segments INT DEFAULT 0,
          
          -- Timestamps
          sent_at TIMESTAMP,
          delivered_at TIMESTAMP,
          read_at TIMESTAMP,
          
          -- Status and Metadata
          status VARCHAR(20) DEFAULT 'active',
          raw_webhook_data JSON,
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ON UPDATE CURRENT_TIMESTAMP,
          INDEX (conversation_id),
          INDEX (client_id),
          INDEX (from_number),
          INDEX (to_number),
          INDEX (created_at),
          INDEX (direction)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // Alter existing messages table if it exists (to support emojis and LINE User IDs)
      try {
        await pool.query(`
          ALTER TABLE messages 
          MODIFY COLUMN body TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          MODIFY COLUMN profile_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          MODIFY COLUMN error_message TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          MODIFY COLUMN from_number VARCHAR(255) NOT NULL,
          MODIFY COLUMN to_number VARCHAR(255) NOT NULL,
          CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
        `);
        this.logger.log('✅ Updated messages table charset to utf8mb4 and column sizes for LINE User ID support');
      } catch (error: any) {
        // Ignore if columns don't exist or already converted
        if (!error.message?.includes('Duplicate column name') && 
            !error.message?.includes('Unknown column') &&
            !error.message?.includes('doesn\'t exist')) {
          this.logger.warn('⚠️  Could not alter messages table:', error.message);
        }
      }

      // Create attachments table
      await pool.query(`
        CREATE TABLE IF NOT EXISTS attachments (
          id CHAR(36) PRIMARY KEY,
          message_id CHAR(36) NOT NULL,
          file_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          original_file_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          file_url VARCHAR(1000),
          file_size BIGINT,
          mime_type VARCHAR(100),
          media_type VARCHAR(50),
          duration INT,
          width INT,
          height INT,
          status VARCHAR(20) DEFAULT 'active',
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX(message_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // Alter existing attachments table if it exists
      try {
        await pool.query(`
          ALTER TABLE attachments 
          MODIFY COLUMN file_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          MODIFY COLUMN original_file_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
        `);
        this.logger.log('✅ Updated attachments table charset to utf8mb4');
      } catch (error: any) {
        // Ignore if columns don't exist or already converted
        if (!error.message?.includes('Duplicate column name') && 
            !error.message?.includes('Unknown column')) {
          this.logger.warn('⚠️  Could not alter attachments table charset:', error.message);
        }
      }

      // Create message_templates table
      await pool.query(`
        CREATE TABLE IF NOT EXISTS message_templates (
          id CHAR(36) PRIMARY KEY,
          name VARCHAR(255),
          content TEXT,
          variables JSON,
          category VARCHAR(100),
          is_active TINYINT DEFAULT 1,
          approval_status VARCHAR(50) DEFAULT 'pending',
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Create products table for chatbot automation
      await pool.query(`
        CREATE TABLE IF NOT EXISTS products (
          id CHAR(36) PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          description TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
          is_active TINYINT DEFAULT 1,
          display_order INT DEFAULT 0,
          metadata JSON,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP 
            ON UPDATE CURRENT_TIMESTAMP,
          INDEX (is_active),
          INDEX (display_order)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      // Add chatbot state fields to existing conversations table if they don't exist
      const chatbotFields = [
        { name: 'conversation_state', type: 'VARCHAR(50) DEFAULT \'initial_menu\'' },
        { name: 'selected_mode', type: 'VARCHAR(20) DEFAULT NULL' },
        { name: 'selected_time_slot', type: 'VARCHAR(255) DEFAULT NULL' },
        { name: 'user_query', type: 'TEXT DEFAULT NULL' },
        { name: 'current_product_id', type: 'CHAR(36) DEFAULT NULL' },
      ];

      for (const field of chatbotFields) {
        try {
          await pool.query(`
            ALTER TABLE conversations 
            ADD COLUMN ${field.name} ${field.type}
          `);
          this.logger.log(`✅ Added ${field.name} column to conversations table`);
        } catch (error: any) {
          // Ignore if column already exists
          if (error.message?.includes('Duplicate column name')) {
            this.logger.debug(`Column ${field.name} already exists`);
          } else {
            this.logger.warn(`⚠️  Could not add ${field.name} column:`, error.message);
          }
        }
      }

      // Add index for conversation_state if it doesn't exist
      try {
        await pool.query(`
          CREATE INDEX idx_conversation_state ON conversations(conversation_state)
        `);
        this.logger.log('✅ Created conversation_state index');
      } catch (error: any) {
        // Ignore if index already exists
        if (error.message?.includes('Duplicate key name')) {
          this.logger.debug('Index idx_conversation_state already exists');
        } else {
          this.logger.warn('⚠️  Could not create conversation_state index:', error.message);
        }
      }

      this.logger.log('✅ Client database schema created successfully');
    } catch (error) {
      this.logger.error('❌ Error creating client schema:', error);
      throw error;
    }
  }

  /**
   * Get client database name from identifier and platform
   */
  getClientDbName(identifier: string, platformType: string = 'whatsapp'): string {
    if (platformType === 'line') {
      return this.lineMasterDbService.generateClientDbName(identifier);
    }
    return this.masterDbService.generateClientDbName(identifier, platformType);
  }

  /**
   * Ensure LINE client database exists and is initialized
   */
  async ensureLineClientDatabase(
    identifier: string,
    displayName?: string,
    metadata?: any,
    userId?: string,
    isUserId: boolean = false,
  ): Promise<string> {
    try {
      // Get or create client in LINE master DB
      const client = await this.lineMasterDbService.createOrUpdateClient(
        identifier,
        displayName,
        metadata,
        userId,
        isUserId,
      );
      const clientDbName = client.client_db;

      this.logger.log(`🔍 Ensuring LINE client database: ${clientDbName}`);

      // Check if database exists
      const [databases] = await this.basePool.query(
        `SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA 
         WHERE SCHEMA_NAME = ?`,
        [clientDbName],
      );

      const dbList = databases as any[];

      if (dbList.length === 0) {
        // Create database
        this.logger.log(`📦 Creating LINE database: ${clientDbName}`);
        await this.basePool.query(
          `CREATE DATABASE IF NOT EXISTS \`${clientDbName}\`
           CHARACTER SET utf8mb4
           COLLATE utf8mb4_general_ci`,
        );

        // Get pool for the new database
        const pool = await this.getClientPool(clientDbName);

        // Create schema
        await this.createClientSchema(pool);

        this.logger.log(`✅ LINE client database '${clientDbName}' created and initialized`);
      } else {
        this.logger.log(`✅ LINE client database '${clientDbName}' already exists`);
        // Ensure migrations are run on existing database
        const pool = await this.getClientPool(clientDbName);
        await this.migrateClientSchema(pool);
      }

      return clientDbName;
    } catch (error) {
      this.logger.error(`❌ Error ensuring LINE client database for ${identifier}:`, error);
      throw error;
    }
  }

  /**
   * Migrate client schema (run on existing databases)
   */
  private async migrateClientSchema(pool: mysql.Pool): Promise<void> {
    try {
      // Migrate clients.phone_number from VARCHAR(32) to VARCHAR(255) for LINE User IDs
      try {
        await pool.query(`
          ALTER TABLE clients 
          MODIFY COLUMN phone_number VARCHAR(255) NOT NULL
        `);
        this.logger.log('✅ Migrated clients.phone_number to VARCHAR(255) for LINE User ID support');
      } catch (error: any) {
        // Check if error is because column doesn't exist or is already correct size
        if (error.message?.includes('Unknown column') || 
            error.message?.includes('doesn\'t exist')) {
          // Column doesn't exist, will be created by CREATE TABLE
          return;
        }
        // If it's a different error, log it but don't fail
        if (!error.message?.includes('Duplicate column name')) {
          this.logger.debug(`ℹ️  clients.phone_number migration: ${error.message}`);
        }
      }

      // Migrate messages.from_number and messages.to_number from VARCHAR(32) to VARCHAR(255)
      try {
        await pool.query(`
          ALTER TABLE messages 
          MODIFY COLUMN from_number VARCHAR(255) NOT NULL,
          MODIFY COLUMN to_number VARCHAR(255) NOT NULL
        `);
        this.logger.log('✅ Migrated messages.from_number and to_number to VARCHAR(255) for LINE User ID support');
      } catch (error: any) {
        if (!error.message?.includes('Unknown column') && 
            !error.message?.includes('doesn\'t exist') &&
            !error.message?.includes('Duplicate column name')) {
          this.logger.debug(`ℹ️  messages column migration: ${error.message}`);
        }
      }
    } catch (error: any) {
      this.logger.warn('⚠️  Error during schema migration:', error.message);
      // Don't throw - migrations are best effort
    }
  }

  /**
   * Ensure shared database exists (for products, templates, etc.)
   */
  async ensureSharedDatabase(): Promise<string> {
    const sharedDbName = 'client_shared';
    try {
      this.logger.log(`🔍 Ensuring shared database: ${sharedDbName}`);

      // Check if database exists
      const [databases] = await this.basePool.query(
        `SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA 
         WHERE SCHEMA_NAME = ?`,
        [sharedDbName],
      );

      const dbList = databases as any[];

      if (dbList.length === 0) {
        // Create database
        this.logger.log(`📦 Creating shared database: ${sharedDbName}`);
        await this.basePool.query(
          `CREATE DATABASE IF NOT EXISTS \`${sharedDbName}\`
           CHARACTER SET utf8mb4
           COLLATE utf8mb4_general_ci`,
        );

        // Get pool for the new database
        const pool = await this.getClientPool(sharedDbName);

        // Create schema (products table will be created here)
        await this.createClientSchema(pool);

        this.logger.log(`✅ Shared database '${sharedDbName}' created and initialized`);
      } else {
        this.logger.log(`✅ Shared database '${sharedDbName}' already exists`);
      }

      return sharedDbName;
    } catch (error) {
      this.logger.error(`❌ Error ensuring shared database:`, error);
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

  /**
   * Close all connection pools
   */
  async onModuleDestroy() {
    // Close all client pools
    for (const [dbName, pool] of this.pools.entries()) {
      await pool.end();
      this.logger.log(`🔌 Closed connection pool for: ${dbName}`);
    }

    // Close base pool
    await this.basePool.end();
    this.logger.log('🔌 Tenant database connections closed');
  }
}
