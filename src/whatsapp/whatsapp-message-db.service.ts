import { Injectable, Logger } from '@nestjs/common';
import { MasterDatabaseService } from '../database/master-database.service';
import { TenantDatabaseService } from '../database/tenant-database.service';
import * as mysql from 'mysql2/promise';

export interface Attachment {
  url: string;
  contentType: string;
  mediaSid?: string;
  filename?: string;
  mediaType?: string;
  fileSize?: number;
  duration?: number;
  width?: number;
  height?: number;
  metadata?: any;
}

export interface Message {
  id: string;
  phoneNumber: string; // User's phone number (for UI display)
  message: string;
  direction: 'incoming' | 'outgoing';
  timestamp: Date;
  messageSid?: string;
  status?: string;
  attachments?: Attachment[];
  // Twilio webhook fields
  fromNumber?: string;
  toNumber?: string;
  profileName?: string;
  waId?: string;
  accountSid?: string;
  smsMessageSid?: string;
  smsSid?: string;
  messageType?: string;
  templateName?: string;
  numMedia?: number;
  numSegments?: number;
  rawWebhookData?: any;
}

@Injectable()
export class WhatsappMessageDbService {
  private readonly logger = new Logger(WhatsappMessageDbService.name);

  constructor(
    private masterDbService: MasterDatabaseService,
    private tenantDbService: TenantDatabaseService,
  ) {
    this.logger.log('📦 WhatsApp Message DB Service initialized');
  }

  /**
   * Normalize phone number for database lookups
   * Removes whatsapp: prefix, + sign, and keeps only digits
   * Example: "whatsapp:+917418288117" -> "917418288117"
   */
  private normalizePhoneNumber(phoneNumber: string): string {
    if (!phoneNumber) return '';
    // Remove whatsapp: prefix
    let normalized = phoneNumber.replace(/^whatsapp:/i, '');
    // Remove + sign
    normalized = normalized.replace(/^\+/, '');
    // Keep only digits (for consistent lookup)
    return normalized.replace(/\D/g, '');
  }

  /**
   * Ensure client database exists before operations
   */
  private async ensureClientDb(phoneNumber: string): Promise<string> {
    this.logger.log(`🔍 Ensuring client database for: ${phoneNumber}`);
    const normalizedPhone = this.normalizePhoneNumber(phoneNumber);
    return await this.tenantDbService.ensureClientDatabase(normalizedPhone, 'whatsapp');
  }

  /**
   * Get or create client record in client database
   */
  private async getOrCreateClient(
    pool: mysql.Pool,
    phoneNumber: string,
    displayName?: string,
  ): Promise<string> {
    try {
      // Normalize phone number for consistent storage and lookup
      const normalizedPhone = this.normalizePhoneNumber(phoneNumber);
      
      // Check if client exists (try both normalized and original formats)
      const [rows] = await pool.query(
        `SELECT id FROM clients 
         WHERE (phone_number = ? OR phone_number = ? OR phone_number = ?) 
         AND status != 'deleted' 
         LIMIT 1`,
        [normalizedPhone, phoneNumber, phoneNumber.replace(/^\+/, '')],
      );

      const clients = rows as any[];
      if (clients.length > 0) {
        this.logger.debug(`✅ Client exists: ${phoneNumber} (found as: ${clients[0].id})`);
        return clients[0].id;
      }

      // Create new client with normalized phone number
      const clientId = this.generateUUID();
      await pool.query(
        `INSERT INTO clients (id, phone_number, display_name, status)
         VALUES (?, ?, ?, 'active')`,
        [clientId, normalizedPhone, displayName || phoneNumber],
      );

      this.logger.log(`✅ Created client record: ${phoneNumber} (stored as: ${normalizedPhone})`);
      return clientId;
    } catch (error) {
      this.logger.error(`❌ Error getting/creating client:`, error);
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
      // Check if conversation exists
      const [rows] = await pool.query(
        `SELECT id FROM conversations WHERE client_id = ? AND status != 'deleted' LIMIT 1`,
        [clientId],
      );

      const conversations = rows as any[];
      if (conversations.length > 0) {
        return conversations[0].id;
      }

      // Create new conversation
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
   * @param message - Message data
   * @param routingPhoneNumber - Optional: Phone number for database routing
   *                            If not provided, uses message.phoneNumber for routing
   *                            This determines which database to use (client_<phone>)
   */
  async addMessage(
    message: Omit<Message, 'id' | 'timestamp'>,
    routingPhoneNumber?: string,
  ): Promise<Message> {
    try {
      const phoneNumber = message.phoneNumber; // User's phone number (for storing message/conversation)
      // Use routingPhoneNumber for database selection, fallback to phoneNumber
      // This creates database per USER: client_917418288117
      const dbRoutingNumber = routingPhoneNumber || phoneNumber;
      
      // Normalize phone numbers for consistent storage
      const normalizedRoutingPhone = this.normalizePhoneNumber(dbRoutingNumber);
      const normalizedPhone = this.normalizePhoneNumber(phoneNumber);

      this.logger.log(`📝 Adding message to database`);
      this.logger.log(`   User phone (for storage): ${phoneNumber} -> ${normalizedPhone}`);
      this.logger.log(`   Database routing phone: ${dbRoutingNumber} -> ${normalizedRoutingPhone}`);

      // Ensure client database exists (use normalized routing phone number)
      // This creates database per USER: client_917418288117
      const clientDbName = await this.ensureClientDb(normalizedRoutingPhone);
      const pool = await this.tenantDbService.getClientPool(clientDbName);

      // Get or create client (use normalized phone number)
      const clientId = await this.getOrCreateClient(pool, normalizedPhone);

      // Get or create conversation
      const conversationId = await this.getOrCreateConversation(pool, clientId);

      // Create message record with all Twilio fields
      const messageId = this.generateUUID();
      const direction = message.direction === 'incoming' ? 'inbound' : 'outbound';
      const now = new Date();

      await pool.query(
        `INSERT INTO messages 
         (id, conversation_id, client_id, direction, message_type, body,
          provider_message_id, sms_message_sid, sms_sid, message_sid, account_sid,
          from_number, to_number, wa_id, profile_name,
          provider_status, num_media, num_segments,
          status, raw_webhook_data, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          messageId,
          conversationId,
          clientId,
          direction,
          message.messageType || 'text',
          message.message,
          message.messageSid || null,
          message.smsMessageSid || null,
          message.smsSid || null,
          message.messageSid || null,
          message.accountSid || null,
          message.fromNumber || phoneNumber,
          message.toNumber || dbRoutingNumber,
          message.waId || null,
          message.profileName || null,
          message.status || 'sent',
          message.numMedia || 0,
          message.numSegments || 0,
          'active',
          message.rawWebhookData ? JSON.stringify(message.rawWebhookData) : null,
          now,
        ],
      );

      this.logger.log(`✅ Message stored: ${messageId}`);
      this.logger.log(`   Message body: ${message.message?.substring(0, 100)}${message.message?.length > 100 ? '...' : ''}`);
      this.logger.log(`   Has attachments: ${message.attachments ? message.attachments.length : 0}`);

      // Handle attachments if present
      if (message.attachments && message.attachments.length > 0) {
        this.logger.log(`📎 Processing ${message.attachments.length} attachment(s) for message ${messageId}`);
        for (const att of message.attachments) {
          this.logger.log(`   - Attachment: ${att.filename || 'unnamed'} | URL: ${att.url} | Type: ${att.mediaType || 'unknown'}`);
        }
        await this.saveAttachments(pool, messageId, message.attachments);
      } else {
        this.logger.log(`ℹ️  No attachments to save for message ${messageId}`);
      }

      // Update conversation
      await pool.query(
        `UPDATE conversations 
         SET last_message_id = ?,
             last_message_at = ?,
             message_count = message_count + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [messageId, now, conversationId],
      );

      this.logger.log(`✅ Conversation updated: ${conversationId}`);

      return {
        id: messageId,
        phoneNumber,
        message: message.message,
        direction: message.direction,
        timestamp: now,
        messageSid: message.messageSid,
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
      this.logger.log(`💾 Saving ${attachments.length} attachment(s) for message ${messageId}`);
      
      if (!attachments || attachments.length === 0) {
        this.logger.warn(`⚠️  No attachments provided to saveAttachments`);
        return;
      }

      for (let i = 0; i < attachments.length; i++) {
        const attachment = attachments[i];
        const attachmentId = this.generateUUID();
        
        this.logger.log(`   Processing attachment ${i + 1}/${attachments.length}:`);
        this.logger.log(`      URL: ${attachment.url}`);
        this.logger.log(`      Filename: ${attachment.filename || 'null'}`);
        this.logger.log(`      ContentType: ${attachment.contentType || 'null'}`);
        this.logger.log(`      MediaType: ${attachment.mediaType || 'null'}`);
        
        // Prepare metadata JSON
        const metadataJson = attachment.metadata 
          ? (typeof attachment.metadata === 'string' 
              ? attachment.metadata 
              : JSON.stringify(attachment.metadata))
          : null;

        // Include mediaSid in metadata if present
        let finalMetadata = metadataJson;
        if (attachment.mediaSid) {
          try {
            const metadataObj = metadataJson ? JSON.parse(metadataJson) : {};
            metadataObj.mediaSid = attachment.mediaSid;
            finalMetadata = JSON.stringify(metadataObj);
          } catch (e) {
            // If parsing fails, create new metadata object
            finalMetadata = JSON.stringify({ mediaSid: attachment.mediaSid });
          }
        }

        const insertResult = await pool.query(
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
            finalMetadata,
          ],
        );
        
        this.logger.log(`   ✅ Saved attachment ${i + 1}: ${attachment.filename || 'unnamed'} (${attachment.mediaType || 'document'})`);
        this.logger.log(`      Attachment ID: ${attachmentId}`);
        this.logger.log(`      Message ID: ${messageId}`);
        if (attachment.fileSize) {
          this.logger.log(`      Size: ${attachment.fileSize} bytes`);
        }
        if (attachment.width && attachment.height) {
          this.logger.log(`      Dimensions: ${attachment.width}x${attachment.height}`);
        }
        if (attachment.duration) {
          this.logger.log(`      Duration: ${attachment.duration}s`);
        }
      }

      // Verify attachments were saved
      const [verifyRows] = await pool.query(
        `SELECT COUNT(*) as count FROM attachments WHERE message_id = ?`,
        [messageId],
      );
      const verifyResult = verifyRows as any[];
      const savedCount = verifyResult[0]?.count || 0;
      
      this.logger.log(`✅ Successfully saved ${savedCount} attachment(s) for message ${messageId}`);
      
      if (savedCount !== attachments.length) {
        this.logger.warn(`⚠️  Attachment count mismatch: Expected ${attachments.length}, saved ${savedCount}`);
      }
    } catch (error) {
      this.logger.error(`❌ Error saving attachments for message ${messageId}:`, error);
      this.logger.error(`   Error details:`, error instanceof Error ? error.message : String(error));
      this.logger.error(`   Stack trace:`, error instanceof Error ? error.stack : 'No stack trace');
      // Don't throw - attachment failures shouldn't break message storage
    }
  }

  /**
   * Get messages by phone number (user's phone number)
   * Uses user's database directly: client_917418288117
   */
  async getMessagesByPhoneNumber(phoneNumber: string): Promise<Message[]> {
    try {
      // Normalize phone number for consistent lookup
      const normalizedPhone = this.normalizePhoneNumber(phoneNumber);
      this.logger.log(`📖 Fetching messages for user: ${phoneNumber} (normalized: ${normalizedPhone})`);

      // Get user's database directly (whatsapp_client_917418288117)
      const clientDbName = this.tenantDbService.getClientDbName(normalizedPhone, 'whatsapp');
      this.logger.log(`   Database: ${clientDbName}`);
      
      try {
        const pool = await this.tenantDbService.getClientPool(clientDbName);

        // Find user record in this database (try both normalized and original formats)
        const [userRows] = await pool.query(
          `SELECT id FROM clients 
           WHERE (phone_number = ? OR phone_number = ? OR phone_number = ?) 
           AND status != 'deleted' 
           LIMIT 1`,
          [normalizedPhone, phoneNumber, phoneNumber.replace(/^\+/, '')],
        );

        const users = userRows as any[];
        this.logger.log(`   Found ${users.length} user record(s)`);
        
        if (users.length === 0) {
          this.logger.log(`ℹ️  No user found in database ${clientDbName}`);
          return [];
        }

        const userId = users[0].id;
        this.logger.log(`   User ID: ${userId}`);

        // Get conversation for this user
        const [convRows] = await pool.query(
          `SELECT id FROM conversations WHERE client_id = ? AND status != 'deleted' LIMIT 1`,
          [userId],
        );

        const conversations = convRows as any[];
        this.logger.log(`   Found ${conversations.length} conversation(s)`);
        
        if (conversations.length === 0) {
          this.logger.log(`ℹ️  No conversation found for user ${phoneNumber}`);
          return [];
        }

        const conversationId = conversations[0].id;
        this.logger.log(`   Conversation ID: ${conversationId}`);

        // Get messages for this conversation
        const [messageRows] = await pool.query(
          `SELECT m.* FROM messages m
           WHERE m.conversation_id = ? AND m.status != 'deleted'
           ORDER BY m.created_at ASC`,
          [conversationId],
        );

        const messages = messageRows as any[];
        this.logger.log(`   Found ${messages.length} message(s) in database`);
        const result: Message[] = [];

      for (const msg of messages) {
        // Get attachments for this message
        const [attRows] = await pool.query(
          `SELECT * FROM attachments 
           WHERE message_id = ? AND status != 'deleted'`,
          [msg.id],
        );

        const attachments_db = attRows as any[];
        const attachments: Attachment[] = attachments_db.map((att) => {
          // Parse metadata if it's a string
          let metadata: any = null;
          try {
            if (att.metadata) {
              metadata = typeof att.metadata === 'string' 
                ? JSON.parse(att.metadata) 
                : att.metadata;
            }
          } catch (e) {
            // If parsing fails, leave as null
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
            mediaSid: metadata?.mediaSid || undefined,
            metadata: metadata || undefined,
          };
        });

        // Safely parse raw_webhook_data
        let rawWebhookData: any = undefined;
        try {
          if (msg.raw_webhook_data) {
            rawWebhookData = typeof msg.raw_webhook_data === 'string' 
              ? JSON.parse(msg.raw_webhook_data) 
              : msg.raw_webhook_data;
          }
        } catch (parseError) {
          this.logger.warn(`     ⚠️  Failed to parse raw_webhook_data for message ${msg.id}:`, parseError);
          rawWebhookData = undefined;
        }

        result.push({
          id: msg.id,
          phoneNumber: msg.from_number || phoneNumber, // User's phone number
          message: msg.body || '',
          direction: msg.direction === 'inbound' ? 'incoming' : 'outgoing',
          timestamp: msg.created_at,
          messageSid: msg.provider_message_id || msg.message_sid,
          status: msg.provider_status,
          attachments: attachments.length > 0 ? attachments : undefined,
          // Include Twilio fields
          fromNumber: msg.from_number,
          toNumber: msg.to_number,
          profileName: msg.profile_name,
          waId: msg.wa_id,
          accountSid: msg.account_sid,
          smsMessageSid: msg.sms_message_sid,
          smsSid: msg.sms_sid,
          messageType: msg.message_type,
          numMedia: msg.num_media,
          numSegments: msg.num_segments,
          rawWebhookData: rawWebhookData,
        });
      }

        this.logger.log(`✅ Retrieved ${result.length} message(s) for user ${phoneNumber} from ${clientDbName}`);
        return result;
      } catch (dbError: any) {
        // Check if database doesn't exist
        if (dbError.code === 'ER_BAD_DB_ERROR' || dbError.message?.includes('Unknown database')) {
          this.logger.log(`ℹ️  Database ${clientDbName} does not exist yet`);
          return [];
        }
        throw dbError; // Re-throw other errors
      }
    } catch (error) {
      this.logger.error(`❌ Error getting messages for ${phoneNumber}:`, error);
      this.logger.error(`   Error details:`, error instanceof Error ? error.message : String(error));
      // Return empty array on error to prevent UI breakage
      return [];
    }
  }

  /**
   * Get all conversations
   * Each user database contains one conversation (with the client)
   */
  async getConversations(): Promise<{
    phoneNumber: string;
    lastMessage: Message;
    unreadCount: number;
    messageCount: number;
  }[]> {
    try {
      this.logger.log('📖 Fetching all conversations...');

      // Get all active clients from master DB (these are user databases now)
      const masterPool = this.masterDbService.getPool();
      const masterDbName = this.masterDbService.getMasterDbName();
      const [clientRows] = await masterPool.query(
        `SELECT phone_number, client_db FROM \`${masterDbName}\`.master_clients 
         WHERE status != 'deleted' AND platform_type = 'whatsapp'
         ORDER BY updated_at DESC, created_at DESC`,
      );

      const clients = clientRows as any[];
      this.logger.log(`   Found ${clients.length} user database(s) in master DB`);
      const conversations: any[] = [];

      for (const client of clients) {
        try {
          this.logger.log(`   Processing database: ${client.client_db} for user: ${client.phone_number}`);
          const pool = await this.tenantDbService.getClientPool(client.client_db);

          // Each user database has one conversation (with the client)
          // Get the conversation for this user
          const [convRows] = await pool.query(
            `SELECT c.*, cl.phone_number as user_phone_number
             FROM conversations c
             JOIN clients cl ON c.client_id = cl.id
             WHERE c.status != 'deleted' AND cl.status != 'deleted'
             LIMIT 1`,
          );

          const conversations_db = convRows as any[];
          this.logger.log(`     Found ${conversations_db.length} conversation(s) in ${client.client_db}`);

          if (conversations_db.length > 0) {
            const conv = conversations_db[0];

            // Get last message (try last_message_id first, then get latest message)
            let msg: any = null;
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
            
            // If no last_message_id or message not found, get the latest message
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

            // If we have a message, add to conversations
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
                  filename: att.original_file_name,
                  mediaType: att.media_type,
                }));

                // Safely parse raw_webhook_data
                let rawWebhookData: any = undefined;
                try {
                  if (msg.raw_webhook_data) {
                    rawWebhookData = typeof msg.raw_webhook_data === 'string' 
                      ? JSON.parse(msg.raw_webhook_data) 
                      : msg.raw_webhook_data;
                  }
                } catch (parseError) {
                  this.logger.warn(`     ⚠️  Failed to parse raw_webhook_data for message ${msg.id}:`, parseError);
                  rawWebhookData = undefined;
                }

                // Use phone number from master DB or conversation, ensuring it's properly formatted
                const displayPhone = client.phone_number || conv.user_phone_number || msg.from_number;
                // Ensure phone number has + prefix for display
                const formattedPhone = displayPhone && displayPhone.startsWith('+') ? displayPhone : `+${displayPhone || ''}`;
                
                conversations.push({
                  phoneNumber: formattedPhone, // User's phone number (formatted)
                  lastMessage: {
                    id: msg.id,
                    phoneNumber: formattedPhone,
                    message: msg.body || '',
                    direction: msg.direction === 'inbound' ? 'incoming' : 'outgoing',
                    timestamp: msg.created_at,
                    messageSid: msg.provider_message_id || msg.message_sid,
                    status: msg.provider_status,
                    attachments: attachments.length > 0 ? attachments : undefined,
                    // Include Twilio fields
                    fromNumber: msg.from_number,
                    toNumber: msg.to_number,
                    profileName: msg.profile_name,
                    waId: msg.wa_id,
                    accountSid: msg.account_sid,
                    messageType: msg.message_type,
                    rawWebhookData: rawWebhookData,
                  },
                  unreadCount: conv.unread_count || 0,
                  messageCount: conv.message_count || 0,
                });
              } else {
                // Conversation exists but no messages yet - still show it
                const displayPhone = client.phone_number || conv.user_phone_number;
                const formattedPhone = displayPhone && displayPhone.startsWith('+') ? displayPhone : `+${displayPhone || ''}`;
                conversations.push({
                  phoneNumber: formattedPhone,
                  lastMessage: {
                    id: '',
                    phoneNumber: formattedPhone,
                    message: 'No messages yet',
                    direction: 'incoming',
                    timestamp: conv.created_at || new Date(),
                    status: 'active',
                  },
                  unreadCount: conv.unread_count || 0,
                  messageCount: conv.message_count || 0,
                });
              }
          } else {
            // No conversation found but client exists - create a placeholder
            // This handles cases where client exists but conversation wasn't created yet
            const [clientRows] = await pool.query(
              `SELECT phone_number FROM clients WHERE status != 'deleted' LIMIT 1`,
            );
            const clients_db = clientRows as any[];
            if (clients_db.length > 0) {
              const displayPhone = clients_db[0].phone_number || client.phone_number;
              const formattedPhone = displayPhone && displayPhone.startsWith('+') ? displayPhone : `+${displayPhone || ''}`;
              conversations.push({
                phoneNumber: formattedPhone,
                lastMessage: {
                  id: '',
                  phoneNumber: formattedPhone,
                  message: 'No messages yet',
                  direction: 'incoming',
                  timestamp: new Date(),
                  status: 'active',
                },
                unreadCount: 0,
                messageCount: 0,
              });
            }
          }
        } catch (error: any) {
          // Check if database doesn't exist
          if (error.code === 'ER_BAD_DB_ERROR' || error.message?.includes('Unknown database')) {
            this.logger.log(`     ℹ️  Database ${client.client_db} does not exist yet`);
            continue;
          }
          this.logger.warn(`⚠️  Error processing conversation for ${client.phone_number}:`, error);
          // Continue with other conversations
        }
      }

      // Sort by last message timestamp (most recent first)
      conversations.sort((a, b) => {
        const timeA = new Date(a.lastMessage.timestamp).getTime();
        const timeB = new Date(b.lastMessage.timestamp).getTime();
        return timeB - timeA;
      });
      
      this.logger.log(`✅ Retrieved ${conversations.length} conversation(s) total`);
      return conversations;
    } catch (error) {
      this.logger.error(`❌ Error getting conversations:`, error);
      return [];
    }
  }

  /**
   * Get all customer product inquiries
   * Returns inquiries with phone numbers, products, and queries
   */
  async getCustomerInquiries(): Promise<
    Array<{
      phoneNumber: string;
      productName?: string;
      productId?: string;
      query: string;
      timeSlot?: string;
      mode: string;
      timestamp: Date;
      conversationId: string;
    }>
  > {
    try {
      this.logger.log('📋 Fetching customer inquiries...');

      // Get all active clients from master DB
      const masterPool = this.masterDbService.getPool();
      const masterDbName = this.masterDbService.getMasterDbName();
      const [clientRows] = await masterPool.query(
        `SELECT phone_number, client_db FROM \`${masterDbName}\`.master_clients 
         WHERE status != 'deleted' AND platform_type = 'whatsapp'
         ORDER BY updated_at DESC`,
      );

      const clients = clientRows as any[];
      const inquiries: any[] = [];

      for (const client of clients) {
        try {
          const pool = await this.tenantDbService.getClientPool(client.client_db);

          // Get conversations with queries
          const [convRows] = await pool.query(
            `SELECT c.*, cl.phone_number as user_phone_number
             FROM conversations c
             JOIN clients cl ON c.client_id = cl.id
             WHERE c.status != 'deleted' 
             AND cl.status != 'deleted'
             AND c.user_query IS NOT NULL
             AND c.user_query != ''
             AND c.selected_mode = 'automation'
             LIMIT 1`,
          );

          const conversations = convRows as any[];
          if (conversations.length > 0) {
            const conv = conversations[0];
            const displayPhone = client.phone_number || conv.user_phone_number;
            const formattedPhone = displayPhone && displayPhone.startsWith('+') ? displayPhone : `+${displayPhone || ''}`;

            // Get product name if product ID exists
            let productName: string | undefined;
            if (conv.current_product_id) {
              try {
                const sharedPool = await this.tenantDbService.getClientPool('client_shared');
                const [productRows] = await sharedPool.query(
                  `SELECT name FROM products WHERE id = ? AND is_active = 1 LIMIT 1`,
                  [conv.current_product_id],
                );
                const products = productRows as any[];
                if (products.length > 0) {
                  productName = products[0].name;
                }
              } catch (error) {
                this.logger.warn(`Could not fetch product name for ${conv.current_product_id}`);
              }
            }

            inquiries.push({
              phoneNumber: formattedPhone,
              productName,
              productId: conv.current_product_id || undefined,
              query: conv.user_query,
              timeSlot: conv.selected_time_slot || undefined,
              mode: conv.selected_mode || 'automation',
              timestamp: conv.updated_at || conv.created_at,
              conversationId: conv.id,
            });
          }
        } catch (error: any) {
          if (error.code === 'ER_BAD_DB_ERROR' || error.message?.includes('Unknown database')) {
            continue;
          }
          this.logger.warn(`⚠️  Error processing inquiry for ${client.phone_number}:`, error);
        }
      }

      // Sort by timestamp (most recent first)
      inquiries.sort((a, b) => {
        const timeA = new Date(a.timestamp).getTime();
        const timeB = new Date(b.timestamp).getTime();
        return timeB - timeA;
      });

      this.logger.log(`✅ Retrieved ${inquiries.length} inquiry/inquiries`);
      return inquiries;
    } catch (error) {
      this.logger.error(`❌ Error getting customer inquiries:`, error);
      return [];
    }
  }

  /**
   * Get all messages across all conversations
   */
  async getAllMessages(): Promise<Message[]> {
    try {
      this.logger.log('📖 Fetching all messages...');

      const conversations = await this.getConversations();
      const allMessages: Message[] = [];

      for (const conv of conversations) {
        const messages = await this.getMessagesByPhoneNumber(conv.phoneNumber);
        allMessages.push(...messages);
      }

      // Sort by timestamp descending
      allMessages.sort(
        (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
      );

      this.logger.log(`✅ Retrieved ${allMessages.length} total message(s)`);
      return allMessages;
    } catch (error) {
      this.logger.error(`❌ Error getting all messages:`, error);
      return [];
    }
  }

  /**
   * Clear all messages (soft delete)
   */
  async clearMessages(): Promise<void> {
    try {
      this.logger.log('🗑️  Clearing all messages (soft delete)...');

      const masterPool = this.masterDbService.getPool();
      const [clientRows] = await masterPool.query(
        `SELECT client_db FROM \`${this.masterDbService.getMasterDbName()}\`.master_clients WHERE status != 'deleted'`,
      );

      const clients = clientRows as any[];

      for (const client of clients) {
        try {
          const pool = await this.tenantDbService.getClientPool(client.client_db);
          await pool.query(`UPDATE messages SET status = 'deleted' WHERE status != 'deleted'`);
          await pool.query(`UPDATE conversations SET status = 'deleted' WHERE status != 'deleted'`);
        } catch (error) {
          this.logger.warn(`⚠️  Error clearing messages for ${client.client_db}:`, error);
        }
      }

      this.logger.log('✅ All messages cleared');
    } catch (error) {
      this.logger.error(`❌ Error clearing messages:`, error);
      throw error;
    }
  }

  /**
   * Clear messages for a specific phone number (soft delete)
   * Uses user's database directly: client_917418288117
   */
  async clearMessagesByPhoneNumber(phoneNumber: string): Promise<void> {
    try {
      // Normalize phone number for consistent lookup
      const normalizedPhone = this.normalizePhoneNumber(phoneNumber);
      this.logger.log(`🗑️  Clearing messages for user: ${phoneNumber} (normalized: ${normalizedPhone})`);

      // Get user's database directly (whatsapp_client_917418288117)
      const clientDbName = this.tenantDbService.getClientDbName(normalizedPhone, 'whatsapp');
      
      try {
        const pool = await this.tenantDbService.getClientPool(clientDbName);

        // Find user record in this database (try both normalized and original formats)
        const [userRows] = await pool.query(
          `SELECT id FROM clients 
           WHERE (phone_number = ? OR phone_number = ? OR phone_number = ?) 
           AND status != 'deleted' 
           LIMIT 1`,
          [normalizedPhone, phoneNumber, phoneNumber.replace(/^\+/, '')],
        );

        const users = userRows as any[];
        if (users.length === 0) {
          this.logger.log(`ℹ️  No user found in database ${clientDbName}`);
          return;
        }

        const userId = users[0].id;

        // Get conversation for this user
        const [convRows] = await pool.query(
          `SELECT id FROM conversations WHERE client_id = ? AND status != 'deleted' LIMIT 1`,
          [userId],
        );

        const conversations = convRows as any[];
        if (conversations.length === 0) {
          return;
        }

        const conversationId = conversations[0].id;

        // Soft delete messages
        await pool.query(
          `UPDATE messages SET status = 'deleted' 
           WHERE conversation_id = ? AND status != 'deleted'`,
          [conversationId],
        );

        // Soft delete conversation
        await pool.query(
          `UPDATE conversations SET status = 'deleted' 
           WHERE id = ? AND status != 'deleted'`,
          [conversationId],
        );

        this.logger.log(`✅ Messages cleared for user ${phoneNumber} in ${clientDbName}`);
      } catch (error) {
        this.logger.warn(`⚠️  Error clearing in database ${clientDbName}:`, error);
        // Continue - don't throw, just log
      }
    } catch (error) {
      this.logger.error(`❌ Error clearing messages:`, error);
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

