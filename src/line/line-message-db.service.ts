import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { LineMasterDatabaseService } from '../database/line-master-database.service';
import { TenantDatabaseService } from '../database/tenant-database.service';
import * as mysql from 'mysql2/promise';

export interface Attachment {
  url: string;
  contentType: string;
  filename?: string;
  mediaType?: string;
  fileSize?: number;
  duration?: number;
  width?: number;
  height?: number;
  previewUrl?: string;
  metadata?: any;
}

export interface Message {
  id: string;
  userId: string; // LINE user ID
  message: string;
  direction: 'incoming' | 'outgoing';
  timestamp: Date;
  messageId?: string;
  status?: string;
  attachments?: Attachment[];
  messageType?: string;
  rawWebhookData?: any;
}

@Injectable()
export class LineMessageDbService implements OnModuleInit {
  private readonly logger = new Logger(LineMessageDbService.name);

  constructor(
    private lineMasterDbService: LineMasterDatabaseService,
    private tenantDbService: TenantDatabaseService,
  ) {
    this.logger.log('📦 LINE Message DB Service initialized');
  }

  /**
   * Ensure LINE master database exists when LINE module initializes
   */
  async onModuleInit() {
    try {
      this.logger.log('🔍 LINE: Verifying LINE master database exists...');
      await this.lineMasterDbService.ensureMasterDatabase();
      this.logger.log('✅ LINE: LINE master database verified and ready');
    } catch (error) {
      this.logger.error('❌ LINE: Error verifying LINE master database:', error);
      // Don't throw - let the app continue, but log the error
    }
  }

  /**
   * Normalize user ID for database lookups
   * For LINE User IDs, we only remove non-alphanumeric but keep full length (30-35 chars)
   * This is used for database naming, but actual User IDs are stored as-is
   */
  private normalizeUserId(userId: string): string {
    if (!userId) return '';
    // For LINE User IDs (start with U), keep full length but remove non-alphanumeric
    // This ensures database names are consistent while preserving User ID integrity
    if (userId.startsWith('U')) {
      // LINE User ID - remove non-alphanumeric but keep full length
      return userId.replace(/[^a-zA-Z0-9]/g, '');
    }
    // For phone numbers or other IDs, limit to 32 chars for database naming
    return userId.replace(/[^a-zA-Z0-9]/g, '').substring(0, 32);
  }

  /**
   * Ensure client database exists before operations
   */
  private async ensureClientDb(userId: string, phoneNumber?: string): Promise<string> {
    this.logger.log(`🔍 Ensuring client database for LINE user: ${userId}`);
    // Use LINE-specific method
    return await this.tenantDbService.ensureLineClientDatabase(
      userId,
      undefined,
      phoneNumber ? { phone_number: phoneNumber } : undefined,
      userId,
      true, // isUserId = true
    );
  }

  /**
   * Get LINE User ID from phone number (lookup in LINE master database)
   */
  async getUserIdFromPhoneNumber(phoneNumber: string): Promise<string | null> {
    try {
      const masterPool = this.lineMasterDbService.getPool();
      const masterDbName = this.lineMasterDbService.getMasterDbName();
      
      // Normalize phone number (try multiple formats)
      const normalizedPhone = phoneNumber.replace(/\D/g, '');
      const withPlus = phoneNumber.startsWith('+') ? phoneNumber : `+${normalizedPhone}`;
      const withCountryCode = normalizedPhone.length === 10 ? `91${normalizedPhone}` : normalizedPhone; // Assume India if 10 digits
      
      // Try to find User ID in LINE master database
      const [rows] = await masterPool.query(
        `SELECT phone_number, user_id, metadata 
         FROM \`${masterDbName}\`.master_clients 
         WHERE status != 'deleted'
         AND (
           phone_number = ? OR 
           phone_number = ? OR 
           phone_number = ? OR
           JSON_EXTRACT(metadata, '$.phone_number') = ? OR
           JSON_EXTRACT(metadata, '$.phone_number') = ?
         )
         LIMIT 1`,
        [phoneNumber, normalizedPhone, withPlus, phoneNumber, normalizedPhone],
      );

      const clients = rows as any[];
      if (clients.length > 0) {
        const client = clients[0];
        // Check user_id field first
        if (client.user_id && client.user_id.startsWith('U')) {
          return client.user_id;
        }
        // Check if phone_number is actually a User ID (starts with U)
        if (client.phone_number && client.phone_number.startsWith('U')) {
          return client.phone_number;
        }
        // Check metadata for User ID
        if (client.metadata) {
          try {
            const metadata = typeof client.metadata === 'string' 
              ? JSON.parse(client.metadata) 
              : client.metadata;
            if (metadata.userId && metadata.userId.startsWith('U')) {
              return metadata.userId;
            }
            if (metadata.user_id && metadata.user_id.startsWith('U')) {
              return metadata.user_id;
            }
          } catch (e) {
            // Ignore parse errors
          }
        }
      }
      
      return null;
    } catch (error) {
      this.logger.error(`❌ Error looking up User ID from phone number:`, error);
      return null;
    }
  }

  /**
   * Store phone number to User ID mapping in LINE master database
   */
  async storePhoneToUserIdMapping(phoneNumber: string, userId: string): Promise<void> {
    try {
      // Use LINE master database service to create/update client with both phone and user ID
      await this.lineMasterDbService.createOrUpdateClient(
        userId,
        undefined,
        { phone_number: phoneNumber },
        userId,
        true, // isUserId = true
      );
      
      this.logger.log(`✅ Stored phone number mapping: ${phoneNumber} -> ${userId}`);
    } catch (error) {
      this.logger.error(`❌ Error storing phone number mapping:`, error);
      // Don't throw - this is optional
    }
  }

  /**
   * Update client display name in LINE master database
   */
  async updateClientDisplayName(userId: string, displayName: string): Promise<void> {
    try {
      this.logger.log(`📝 Updating display name for User ID: ${userId} -> ${displayName}`);
      
      // Update display name in master database
      await this.lineMasterDbService.createOrUpdateClient(
        userId,
        displayName,
        undefined,
        userId,
        true, // isUserId = true
      );
      
      this.logger.log(`✅ Updated display name for User ID: ${userId} -> ${displayName}`);
    } catch (error) {
      this.logger.error(`❌ Error updating display name for User ID ${userId}:`, error);
      // Don't throw - this is optional, just log the error
    }
  }

  /**
   * Get message by provider message ID (LINE message ID) to detect duplicates
   */
  async getMessageByProviderId(providerMessageId: string, userId?: string): Promise<Message | null> {
    try {
      // If userId is provided, check that user's database first (more efficient)
      if (userId) {
        const normalizedUserId = this.normalizeUserId(userId);
        const clientDbName = await this.tenantDbService.getClientDbName(normalizedUserId, 'line');
        
        try {
          const pool = await this.tenantDbService.getClientPool(clientDbName);
          const [rows] = await pool.query(
            `SELECT * FROM messages 
             WHERE provider_message_id = ? AND status != 'deleted' 
             LIMIT 1`,
            [providerMessageId],
          );
          
          const messages = rows as any[];
          if (messages.length > 0) {
            return this.mapDbMessageToMessage(messages[0]);
          }
        } catch (error: any) {
          // Database might not exist yet, continue to search all databases
          if (error.code !== 'ER_BAD_DB_ERROR' && !error.message?.includes('Unknown database')) {
            this.logger.warn(`Error checking message in user DB: ${error.message}`);
          }
        }
      }

      // If not found in specific user DB, search all LINE client databases
      const masterPool = this.lineMasterDbService.getPool();
      const masterDbName = this.lineMasterDbService.getMasterDbName();
      
      const [clientRows] = await masterPool.query(
        `SELECT client_db FROM \`${masterDbName}\`.master_clients 
         WHERE status != 'deleted'`,
      );

      const clients = clientRows as any[];
      
      for (const client of clients) {
        try {
          const pool = await this.tenantDbService.getClientPool(client.client_db);
          const [rows] = await pool.query(
            `SELECT * FROM messages 
             WHERE provider_message_id = ? AND status != 'deleted' 
             LIMIT 1`,
            [providerMessageId],
          );
          
          const messages = rows as any[];
          if (messages.length > 0) {
            return this.mapDbMessageToMessage(messages[0]);
          }
        } catch (error: any) {
          // Skip databases that don't exist or have errors
          if (error.code !== 'ER_BAD_DB_ERROR' && !error.message?.includes('Unknown database')) {
            this.logger.warn(`Error checking message in DB ${client.client_db}: ${error.message}`);
          }
          continue;
        }
      }

      return null;
    } catch (error) {
      this.logger.error(`❌ Error getting message by provider ID ${providerMessageId}:`, error);
      return null;
    }
  }

  /**
   * Map database message row to Message interface
   */
  private mapDbMessageToMessage(dbMessage: any): Message {
    // This is a helper method - you may need to adapt it based on your actual DB structure
    return {
      id: dbMessage.id,
      userId: dbMessage.from_number || dbMessage.to_number || '',
      message: dbMessage.body || '',
      direction: dbMessage.direction === 'inbound' ? 'incoming' : 'outgoing',
      timestamp: dbMessage.created_at,
      messageId: dbMessage.provider_message_id,
      status: dbMessage.provider_status,
      messageType: dbMessage.message_type,
    };
  }

  /**
   * Get or create client record in client database
   */
  private async getOrCreateClient(
    pool: mysql.Pool,
    userId: string,
    displayName?: string,
  ): Promise<string> {
    try {
      this.logger.log(`🔍 Checking for client with phone_number = ${userId}`);
      
      // Check if client exists
      const [rows] = await pool.query(
        `SELECT id FROM clients 
         WHERE phone_number = ? AND status != 'deleted' 
         LIMIT 1`,
        [userId],
      );

      const clients = rows as any[];
      if (clients.length > 0) {
        this.logger.log(`✅ Client exists: ${userId} -> ${clients[0].id}`);
        return clients[0].id;
      }

      // Create new client
      this.logger.log(`📝 Creating new client record for: ${userId}`);
      const clientId = this.generateUUID();
      await pool.query(
        `INSERT INTO clients (id, phone_number, display_name, status)
         VALUES (?, ?, ?, 'active')`,
        [clientId, userId, displayName || userId],
      );

      this.logger.log(`✅ Created client record: ${userId} -> ${clientId}`);
      return clientId;
    } catch (error) {
      this.logger.error(`❌ Error getting/creating client:`, error);
      this.logger.error(`   UserId: ${userId}`);
      this.logger.error(`   Error: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  }

  /**
   * Get or create conversation
   */
  private async getOrCreateConversation(
    pool: mysql.Pool,
    clientId: string,
  ): Promise<string> {
    try {
      const [rows] = await pool.query(
        `SELECT id FROM conversations WHERE client_id = ? AND status != 'deleted' LIMIT 1`,
        [clientId],
      );

      const conversations = rows as any[];
      if (conversations.length > 0) {
        return conversations[0].id;
      }

      const conversationId = this.generateUUID();
      await pool.query(
        `INSERT INTO conversations (id, client_id, status)
         VALUES (?, ?, 'active')`,
        [conversationId, clientId],
      );

      this.logger.debug(`✅ Created conversation: ${conversationId}`);
      return conversationId;
    } catch (error) {
      this.logger.error(`❌ Error getting/creating conversation:`, error);
      throw error;
    }
  }

  /**
   * Add message to database
   */
  async addMessage(
    message: Omit<Message, 'id' | 'timestamp'>,
    routingUserId?: string,
  ): Promise<Message> {
    try {
      const userId = message.userId; // Full User ID (e.g., U59b50a098748ca952f436370dde967ca - 33 chars)
      const dbRoutingUserId = routingUserId || userId;
      const normalizedUserId = this.normalizeUserId(dbRoutingUserId); // For database name only

      this.logger.log(`📝 Adding LINE message to database`);
      this.logger.log(`   User ID: ${userId} (length: ${userId.length})`);
      this.logger.log(`   Database routing: ${dbRoutingUserId} -> ${normalizedUserId} (for DB name)`);
      this.logger.log(`   Will store with User ID: ${userId} (full, not normalized)`);

      const clientDbName = await this.ensureClientDb(normalizedUserId);
      const pool = await this.tenantDbService.getClientPool(clientDbName);

      // Use FULL userId for client lookup/storage (not normalized)
      const clientId = await this.getOrCreateClient(pool, userId);
      const conversationId = await this.getOrCreateConversation(pool, clientId);

      // Check for duplicate message by provider_message_id before inserting
      if (message.messageId) {
        const [existingRows] = await pool.query(
          `SELECT id FROM messages 
           WHERE provider_message_id = ? AND status != 'deleted' 
           LIMIT 1`,
          [message.messageId],
        );
        const existingMessages = existingRows as any[];
        if (existingMessages.length > 0) {
          this.logger.log(`⚠️  Duplicate message detected (provider_message_id: ${message.messageId}), skipping insert`);
          // Return the existing message instead of inserting a new one
          const [existingMsgRows] = await pool.query(
            `SELECT * FROM messages WHERE id = ? LIMIT 1`,
            [existingMessages[0].id],
          );
          const existingMsg = (existingMsgRows as any[])[0];
          if (existingMsg) {
            return {
              id: existingMsg.id,
              userId: existingMsg.from_number || existingMsg.to_number || userId,
              message: existingMsg.body || '',
              direction: existingMsg.direction === 'inbound' ? 'incoming' : 'outgoing',
              timestamp: existingMsg.created_at,
              messageId: existingMsg.provider_message_id,
              status: existingMsg.provider_status,
              messageType: existingMsg.message_type,
            };
          }
        }
      }

      const messageId = this.generateUUID();
      const direction = message.direction === 'incoming' ? 'inbound' : 'outbound';
      const now = new Date();

      await pool.query(
        `INSERT INTO messages 
         (id, conversation_id, client_id, direction, message_type, body,
          provider_message_id, provider_status,
          from_number, to_number,
          status, raw_webhook_data, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          messageId,
          conversationId,
          clientId,
          direction,
          message.messageType || 'text',
          message.message,
          message.messageId || null,
          message.status || 'sent',
          userId,
          userId,
          'active',
          message.rawWebhookData ? JSON.stringify(message.rawWebhookData) : null,
          now,
        ],
      );

      this.logger.log(`✅ Message stored: ${messageId}`);

      if (message.attachments && message.attachments.length > 0) {
        await this.saveAttachments(pool, messageId, message.attachments);
      }

      await pool.query(
        `UPDATE conversations 
         SET last_message_id = ?,
             last_message_at = ?,
             message_count = message_count + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [messageId, now, conversationId],
      );

      return {
        id: messageId,
        userId,
        message: message.message,
        direction: message.direction,
        timestamp: now,
        messageId: message.messageId,
        status: message.status,
        attachments: message.attachments,
      };
    } catch (error) {
      this.logger.error(`❌ Error adding message:`, error);
      throw error;
    }
  }

  /**
   * Save attachments to database
   */
  private async saveAttachments(
    pool: mysql.Pool,
    messageId: string,
    attachments: Attachment[],
  ): Promise<void> {
    try {
      for (const attachment of attachments) {
        const attachmentId = this.generateUUID();
        const metadataJson = attachment.metadata
          ? typeof attachment.metadata === 'string'
            ? attachment.metadata
            : JSON.stringify(attachment.metadata)
          : null;

        await pool.query(
          `INSERT INTO attachments 
           (id, message_id, file_name, original_file_name, file_url, 
            file_size, mime_type, media_type, duration, width, height, 
            metadata, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
          [
            attachmentId,
            messageId,
            attachment.filename || null,
            attachment.filename || null,
            attachment.url || null,
            attachment.fileSize || null,
            attachment.contentType || null,
            attachment.mediaType || 'document',
            attachment.duration || null,
            attachment.width || null,
            attachment.height || null,
            metadataJson,
          ],
        );
      }
    } catch (error) {
      this.logger.error(`❌ Error saving attachments:`, error);
    }
  }

  /**
   * Get messages by user ID
   */
  async getMessagesByUserId(userId: string): Promise<Message[]> {
    try {
      this.logger.log(`📨 Getting messages for userId: ${userId} (length: ${userId.length})`);
      const normalizedUserId = this.normalizeUserId(userId);
      this.logger.log(`📨 Normalized userId for DB name: ${normalizedUserId}`);
      
      // Ensure client database exists before querying
      const clientDbName = await this.ensureClientDb(normalizedUserId);
      this.logger.log(`📨 Using database: ${clientDbName}`);
      
      try {
        const pool = await this.tenantDbService.getClientPool(clientDbName);

        // Try multiple User ID variations to find client (handles both 32 and 33 char versions)
        // First try exact match, then try normalized version
        let [userRows] = await pool.query(
          `SELECT id FROM clients 
           WHERE phone_number = ? AND status != 'deleted' 
           LIMIT 1`,
          [userId],
        );

        let users = userRows as any[];
        
        // If not found with exact match, try normalized version
        if (users.length === 0 && normalizedUserId !== userId) {
          this.logger.log(`📨 Trying normalized version: ${normalizedUserId}`);
          [userRows] = await pool.query(
            `SELECT id FROM clients 
             WHERE phone_number = ? AND status != 'deleted' 
             LIMIT 1`,
            [normalizedUserId],
          );
          users = userRows as any[];
        }
        
        // Also try the other way - if searching with normalized, try full version
        if (users.length === 0 && normalizedUserId === userId) {
          // If userId was already normalized, try to find any client that starts with it
          [userRows] = await pool.query(
            `SELECT id FROM clients 
             WHERE phone_number LIKE ? AND status != 'deleted' 
             LIMIT 1`,
            [`${userId}%`],
          );
          users = userRows as any[];
        }

        this.logger.log(`📨 Found ${users.length} client(s) after searching with userId: ${userId}`);
        let conversationId: string | null = null;

        if (users.length > 0) {
          // Client exists, get conversation
          const clientId = users[0].id;
          const [convRows] = await pool.query(
            `SELECT id FROM conversations WHERE client_id = ? AND status != 'deleted' LIMIT 1`,
            [clientId],
          );

          const conversations = convRows as any[];
          if (conversations.length > 0) {
            conversationId = conversations[0].id;
            this.logger.log(`📨 Found conversation: ${conversationId}`);
          } else {
            this.logger.log(`📨 No conversation found for client ${clientId}`);
          }
        }

        // Query messages - either by conversation_id or directly by from_number/to_number
        let messageRows: any[];
        if (conversationId) {
          // Use conversation-based query
          this.logger.log(`📨 Querying messages by conversation_id: ${conversationId}`);
          const [rows] = await pool.query(
            `SELECT m.* FROM messages m
             WHERE m.conversation_id = ? AND m.status != 'deleted'
             ORDER BY m.created_at ASC`,
            [conversationId],
          );
          messageRows = rows as any[];
          this.logger.log(`📨 Found ${messageRows.length} message(s) via conversation`);
        } else {
          // Fallback: query messages directly by userId (from_number or to_number)
          // Try both full userId and normalized version to handle both cases
          this.logger.log(`📨 Querying messages directly by userId: ${userId} (and normalized: ${normalizedUserId})`);
          
          // Try exact match first
          let [rows] = await pool.query(
            `SELECT m.* FROM messages m
             WHERE (m.from_number = ? OR m.to_number = ?) 
             AND m.status != 'deleted'
             ORDER BY m.created_at ASC`,
            [userId, userId],
          );
          messageRows = rows as any[];
          
          // If no results and userId differs from normalized, try normalized version too
          if (messageRows.length === 0 && normalizedUserId !== userId) {
            this.logger.log(`📨 Trying normalized userId for message query: ${normalizedUserId}`);
            const [normalizedRows] = await pool.query(
              `SELECT m.* FROM messages m
               WHERE (m.from_number = ? OR m.to_number = ?) 
               AND m.status != 'deleted'
               ORDER BY m.created_at ASC`,
              [normalizedUserId, normalizedUserId],
            );
            messageRows = normalizedRows as any[];
          }
          
          // Also try LIKE pattern to catch any variation (first 30 chars should match)
          if (messageRows.length === 0 && userId.length >= 30) {
            const prefix = userId.substring(0, 30);
            this.logger.log(`📨 Trying LIKE pattern for message query: ${prefix}%`);
            const [likeRows] = await pool.query(
              `SELECT m.* FROM messages m
               WHERE (m.from_number LIKE ? OR m.to_number LIKE ?) 
               AND m.status != 'deleted'
               ORDER BY m.created_at ASC`,
              [`${prefix}%`, `${prefix}%`],
            );
            messageRows = likeRows as any[];
          }
          
          this.logger.log(`📨 Found ${messageRows.length} message(s) via direct query`);
        }

        const messages = messageRows as any[];
        const result: Message[] = [];

        for (const msg of messages) {
          const [attRows] = await pool.query(
            `SELECT * FROM attachments 
             WHERE message_id = ? AND status != 'deleted'`,
            [msg.id],
          );

          const attachments_db = attRows as any[];
          const attachments: Attachment[] = attachments_db.map((att) => {
            let metadata: any = null;
            try {
              if (att.metadata) {
                metadata = typeof att.metadata === 'string'
                  ? JSON.parse(att.metadata)
                  : att.metadata;
              }
            } catch (e) {
              metadata = null;
            }

            return {
              url: att.file_url,
              contentType: att.mime_type,
              filename: att.original_file_name || att.file_name,
              mediaType: att.media_type,
              fileSize: att.file_size || undefined,
              duration: att.duration || undefined,
              width: att.width || undefined,
              height: att.height || undefined,
              metadata: metadata || undefined,
            };
          });

          let rawWebhookData: any = undefined;
          try {
            if (msg.raw_webhook_data) {
              rawWebhookData = typeof msg.raw_webhook_data === 'string'
                ? JSON.parse(msg.raw_webhook_data)
                : msg.raw_webhook_data;
            }
          } catch (parseError) {
            rawWebhookData = undefined;
          }

          result.push({
            id: msg.id,
            userId: msg.from_number || userId,
            message: msg.body || '',
            direction: msg.direction === 'inbound' ? 'incoming' : 'outgoing',
            timestamp: msg.created_at,
            messageId: msg.provider_message_id,
            status: msg.provider_status,
            attachments: attachments.length > 0 ? attachments : undefined,
            messageType: msg.message_type,
            rawWebhookData,
          });
        }

        this.logger.log(`✅ Returning ${result.length} message(s) for userId: ${userId}`);
        return result;
      } catch (error) {
        this.logger.error(`❌ Error getting messages from database ${clientDbName}:`, error);
        this.logger.error(`   Error details:`, error instanceof Error ? error.message : String(error));
        return [];
      }
    } catch (error) {
      this.logger.error(`❌ Error getting messages for userId ${userId}:`, error);
      this.logger.error(`   Error details:`, error instanceof Error ? error.message : String(error));
      return [];
    }
  }

  /**
   * Get all conversations
   */
  async getConversations(): Promise<{
    userId: string;
    lastMessage: Message;
    unreadCount: number;
    messageCount: number;
  }[]> {
    try {
      this.logger.log('📖 Fetching all LINE conversations...');

      // Get all active LINE clients from master DB
      const masterPool = this.lineMasterDbService.getPool();
      const masterDbName = this.lineMasterDbService.getMasterDbName();
      const [clientRows] = await masterPool.query(
        `SELECT phone_number, user_id, client_db FROM \`${masterDbName}\`.master_clients 
         WHERE status != 'deleted'
         ORDER BY updated_at DESC, created_at DESC`,
      );

      const clients = clientRows as any[];
      this.logger.log(`   Found ${clients.length} LINE user database(s) in master DB`);
      const conversations: any[] = [];

      for (const client of clients) {
        try {
          const userId = client.user_id || client.phone_number;
          this.logger.log(`   Processing database: ${client.client_db} for user: ${userId}`);
          const pool = await this.tenantDbService.getClientPool(client.client_db);

          // Get the conversation for this user
          const [convRows] = await pool.query(
            `SELECT c.*, cl.phone_number as user_id
             FROM conversations c
             JOIN clients cl ON c.client_id = cl.id
             WHERE c.status != 'deleted' AND cl.status != 'deleted'
             LIMIT 1`,
          );

          const conversations_db = convRows as any[];
          let msg: any = null;
          let actualUserId = userId;

          if (conversations_db.length > 0) {
            const conv = conversations_db[0];

            // Get last message
            if (conv.last_message_id) {
              const [msgRows] = await pool.query(
                `SELECT * FROM messages WHERE id = ? AND status != 'deleted' LIMIT 1`,
                [conv.last_message_id],
              );
              const messages = msgRows as any[];
              if (messages.length > 0) {
                msg = messages[0];
              }
            }
            
            if (!msg) {
              const [msgRows] = await pool.query(
                `SELECT * FROM messages 
                 WHERE conversation_id = ? AND status != 'deleted'
                 ORDER BY created_at DESC LIMIT 1`,
                [conv.id],
              );
              const messages = msgRows as any[];
              if (messages.length > 0) {
                msg = messages[0];
              }
            }
          }

          // Fallback: If no conversation record exists, check for messages directly
          if (!msg) {
            this.logger.log(`   No conversation record found, checking for messages directly...`);
            // Get the most recent message from this database
            const [msgRows] = await pool.query(
              `SELECT * FROM messages 
               WHERE status != 'deleted'
               ORDER BY created_at DESC LIMIT 1`,
            );
            const messages = msgRows as any[];
            if (messages.length > 0) {
              msg = messages[0];
              // Use from_number or to_number as userId (prefer from_number for incoming messages)
              actualUserId = msg.from_number || msg.to_number || userId;
              this.logger.log(`   Found message, using userId: ${actualUserId} (from message)`);
            } else {
              this.logger.log(`   No messages found in database ${client.client_db}`);
            }
          }

          if (msg) {
            // Get attachments for last message
            const [attRows] = await pool.query(
              `SELECT * FROM attachments 
               WHERE message_id = ? AND status != 'deleted'`,
              [msg.id],
            );

            const attachments_db = attRows as any[];
            const attachments: Attachment[] = attachments_db.map((att) => ({
              url: att.file_url,
              contentType: att.mime_type,
              filename: att.original_file_name || att.file_name,
              mediaType: att.media_type,
              fileSize: att.file_size || undefined,
              duration: att.duration || undefined,
              width: att.width || undefined,
              height: att.height || undefined,
            }));

            let rawWebhookData: any = undefined;
            try {
              if (msg.raw_webhook_data) {
                rawWebhookData = typeof msg.raw_webhook_data === 'string'
                  ? JSON.parse(msg.raw_webhook_data)
                  : msg.raw_webhook_data;
              }
            } catch (parseError) {
              rawWebhookData = undefined;
            }

            // Count total messages for this user (try both actualUserId and normalized version)
            const normalizedActualUserId = this.normalizeUserId(actualUserId);
            let [countRows] = await pool.query(
              `SELECT COUNT(*) as count FROM messages 
               WHERE (from_number = ? OR to_number = ?) AND status != 'deleted'`,
              [actualUserId, actualUserId],
            );
            let messageCount = (countRows as any[])[0]?.count || 0;
            
            // If count is 0 and actualUserId differs from normalized, try normalized version
            if (messageCount === 0 && normalizedActualUserId !== actualUserId) {
              [countRows] = await pool.query(
                `SELECT COUNT(*) as count FROM messages 
                 WHERE (from_number = ? OR to_number = ?) AND status != 'deleted'`,
                [normalizedActualUserId, normalizedActualUserId],
              );
              messageCount = (countRows as any[])[0]?.count || 0;
            }
            
            this.logger.log(`   Message count for ${actualUserId}: ${messageCount}`);

            // Get display name from master database
            let displayName: string | undefined = undefined;
            try {
              const masterClient = await this.lineMasterDbService.getClientByUserId(actualUserId);
              if (masterClient && masterClient.display_name) {
                displayName = masterClient.display_name;
                this.logger.log(`   Found display name: ${displayName}`);
              }
            } catch (error) {
              // Ignore errors - display name is optional
              this.logger.debug(`   Could not fetch display name for ${actualUserId}`);
            }

            conversations.push({
              userId: actualUserId,
              displayName, // Include display name in response
              lastMessage: {
                id: msg.id,
                userId: actualUserId,
                message: msg.body || '',
                direction: msg.direction === 'inbound' ? 'incoming' : 'outgoing',
                timestamp: msg.created_at,
                messageId: msg.provider_message_id,
                status: msg.provider_status,
                attachments: attachments.length > 0 ? attachments : undefined,
                messageType: msg.message_type,
                rawWebhookData,
              },
              unreadCount: 0,
              messageCount,
            });
          }
        } catch (error: any) {
          if (error.code === 'ER_BAD_DB_ERROR' || error.message?.includes('Unknown database')) {
            this.logger.log(`     ℹ️  Database ${client.client_db} does not exist yet`);
            continue;
          }
          const userId = client.user_id || client.phone_number;
          this.logger.warn(`⚠️  Error processing conversation for ${userId}:`, error);
        }
      }

      // Sort by last message timestamp (most recent first)
      conversations.sort((a, b) => {
        const timeA = new Date(a.lastMessage.timestamp).getTime();
        const timeB = new Date(b.lastMessage.timestamp).getTime();
        return timeB - timeA;
      });
      
      this.logger.log(`✅ Retrieved ${conversations.length} LINE conversation(s) total`);
      return conversations;
    } catch (error) {
      this.logger.error(`❌ Error getting LINE conversations:`, error);
      return [];
    }
  }

  /**
   * Clear messages by user ID
   */
  async clearMessagesByUserId(userId: string): Promise<void> {
    try {
      const normalizedUserId = this.normalizeUserId(userId);
      
      // Ensure client database exists before clearing
      const clientDbName = await this.ensureClientDb(normalizedUserId);

      try {
        const pool = await this.tenantDbService.getClientPool(clientDbName);
        await pool.query(
          `UPDATE messages SET status = 'deleted', updated_at = CURRENT_TIMESTAMP
           WHERE from_number = ? OR to_number = ?`,
          [userId, userId],
        );
      } catch (error) {
        this.logger.error(`❌ Error clearing messages:`, error);
      }
    } catch (error) {
      this.logger.error(`❌ Error clearing messages:`, error);
    }
  }

  /**
   * Generate UUID
   */
  private generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}

