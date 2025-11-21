import { Injectable, Logger } from '@nestjs/common';
import { WhatsappService } from './whatsapp.service';
import { WhatsappMessageDbService } from './whatsapp-message-db.service';
import { TenantDatabaseService } from '../database/tenant-database.service';
import * as mysql from 'mysql2/promise';

export type ConversationState =
  | 'initial_menu'
  | 'automation_time_selection'
  | 'automation_query'
  | 'automation_product_list'
  | 'automation_product_detail'
  | 'realtime_query'
  | 'mcp_ai_assistant'
  | 'manual';

export interface ConversationContext {
  conversationId: string;
  state: ConversationState;
  selectedMode?: 'automation' | 'realtime' | 'mcp_ai';
  selectedTimeSlot?: string;
  userQuery?: string;
  currentProductId?: string;
}

@Injectable()
export class WhatsappChatbotService {
  private readonly logger = new Logger(WhatsappChatbotService.name);

  constructor(
    private readonly whatsappService: WhatsappService,
    private readonly messageDbService: WhatsappMessageDbService,
    private readonly tenantDbService: TenantDatabaseService,
  ) {}

  /**
   * Normalize phone number for database lookups
   */
  private normalizePhoneNumber(phoneNumber: string): string {
    if (!phoneNumber) return '';
    let normalized = phoneNumber.replace(/^whatsapp:/i, '');
    normalized = normalized.replace(/^\+/, '');
    return normalized.replace(/\D/g, '');
  }

  /**
   * Get conversation context from database
   */
  private async getConversationContext(
    pool: mysql.Pool,
    clientId: string,
  ): Promise<ConversationContext | null> {
    try {
      const [rows] = await pool.query(
        `SELECT id, conversation_state, selected_mode, selected_time_slot, 
                user_query, current_product_id
         FROM conversations 
         WHERE client_id = ? AND status != 'deleted' 
         LIMIT 1`,
        [clientId],
      );

      const conversations = rows as any[];
      if (conversations.length === 0) {
        return null;
      }

      const conv = conversations[0];
      return {
        conversationId: conv.id,
        state: (conv.conversation_state || 'initial_menu') as ConversationState,
        selectedMode: conv.selected_mode || undefined,
        selectedTimeSlot: conv.selected_time_slot || undefined,
        userQuery: conv.user_query || undefined,
        currentProductId: conv.current_product_id || undefined,
      };
    } catch (error) {
      this.logger.error('Error getting conversation context:', error);
      return null;
    }
  }

  /**
   * Update conversation state
   */
  private async updateConversationState(
    pool: mysql.Pool,
    conversationId: string,
    updates: Partial<ConversationContext>,
  ): Promise<void> {
    try {
      const updateFields: string[] = [];
      const updateValues: any[] = [];

      if (updates.state !== undefined) {
        updateFields.push('conversation_state = ?');
        updateValues.push(updates.state);
      }
      if (updates.selectedMode !== undefined) {
        updateFields.push('selected_mode = ?');
        updateValues.push(updates.selectedMode);
      }
      if (updates.selectedTimeSlot !== undefined) {
        updateFields.push('selected_time_slot = ?');
        updateValues.push(updates.selectedTimeSlot);
      }
      if (updates.userQuery !== undefined) {
        updateFields.push('user_query = ?');
        updateValues.push(updates.userQuery);
      }
      if (updates.currentProductId !== undefined) {
        updateFields.push('current_product_id = ?');
        updateValues.push(updates.currentProductId);
      }

      if (updateFields.length > 0) {
        updateValues.push(conversationId);
        await pool.query(
          `UPDATE conversations 
           SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          updateValues,
        );
      }
    } catch (error) {
      this.logger.error('Error updating conversation state:', error);
      throw error;
    }
  }

  /**
   * Check if this is the first message from the user
   */
  private async isFirstMessage(
    pool: mysql.Pool,
    clientId: string,
  ): Promise<boolean> {
    try {
      const [rows] = await pool.query(
        `SELECT COUNT(*) as count 
         FROM messages 
         WHERE client_id = ? AND direction = 'inbound' AND status != 'deleted'`,
        [clientId],
      );

      const result = rows as any[];
      return (result[0]?.count || 0) <= 1; // Current message + maybe one previous
    } catch (error) {
      this.logger.error('Error checking first message:', error);
      return false;
    }
  }

  /**
   * Get all active products from shared database
   */
  private async getProducts(): Promise<
    Array<{ id: string; name: string; description: string }>
  > {
    try {
      await this.tenantDbService.ensureSharedDatabase();
      const sharedPool = await this.tenantDbService.getClientPool('client_shared');
      
      const [rows] = await sharedPool.query(
        `SELECT id, name, description 
         FROM products 
         WHERE is_active = 1 
         ORDER BY display_order ASC, name ASC`,
      );

      return (rows as any[]).map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description || '',
      }));
    } catch (error) {
      this.logger.error('Error getting products:', error);
      return [];
    }
  }

  /**
   * Find product by name (fuzzy match) from shared database
   */
  private async findProductByName(
    productName: string,
  ): Promise<{ id: string; name: string; description: string } | null> {
    try {
      await this.tenantDbService.ensureSharedDatabase();
      const sharedPool = await this.tenantDbService.getClientPool('client_shared');
      
      const searchTerm = `%${productName.toLowerCase()}%`;
      const [rows] = await sharedPool.query(
        `SELECT id, name, description 
         FROM products 
         WHERE is_active = 1 AND LOWER(name) LIKE ?
         ORDER BY 
           CASE WHEN LOWER(name) = LOWER(?) THEN 1 ELSE 2 END,
           name ASC
         LIMIT 1`,
        [searchTerm, productName],
      );

      const products = rows as any[];
      if (products.length > 0) {
        return {
          id: products[0].id,
          name: products[0].name,
          description: products[0].description || '',
        };
      }

      return null;
    } catch (error) {
      this.logger.error('Error finding product:', error);
      return null;
    }
  }

  /**
   * Get product by ID from shared database
   */
  private async getProductById(
    productId: string,
  ): Promise<{ id: string; name: string; description: string } | null> {
    try {
      await this.tenantDbService.ensureSharedDatabase();
      const sharedPool = await this.tenantDbService.getClientPool('client_shared');
      
      const [rows] = await sharedPool.query(
        `SELECT id, name, description 
         FROM products 
         WHERE id = ? AND is_active = 1`,
        [productId],
      );

      const products = rows as any[];
      if (products.length > 0) {
        return {
          id: products[0].id,
          name: products[0].name,
          description: products[0].description || '',
        };
      }

      return null;
    } catch (error) {
      this.logger.error('Error getting product by ID:', error);
      return null;
    }
  }

  /**
   * Process incoming message and handle chatbot flow
   */
  async processMessage(
    phoneNumber: string,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    try {
      const normalizedPhone = this.normalizePhoneNumber(phoneNumber);
      const clientDbName = await this.tenantDbService.ensureClientDatabase(
        normalizedPhone,
      );
      const pool = await this.tenantDbService.getClientPool(clientDbName);

      // Get client ID (try multiple phone number formats)
      const [clientRows] = await pool.query(
        `SELECT id FROM clients 
         WHERE (phone_number = ? OR phone_number = ? OR phone_number = ?) 
         AND status != 'deleted' 
         LIMIT 1`,
        [normalizedPhone, phoneNumber, phoneNumber.replace(/^\+/, '')],
      );

      const clients = clientRows as any[];
      let clientId: string;
      
      if (clients.length === 0) {
        this.logger.warn(`Client not found for phone: ${phoneNumber} (normalized: ${normalizedPhone})`);
        // Client should have been created when message was stored, but create it if missing
        try {
          const newClientId = this.generateUUID();
          await pool.query(
            `INSERT INTO clients (id, phone_number, display_name, status)
             VALUES (?, ?, ?, 'active')
             ON DUPLICATE KEY UPDATE status = 'active'`,
            [newClientId, normalizedPhone, phoneNumber],
          );
          this.logger.log(`✅ Created client for chatbot: ${phoneNumber}`);
          clientId = newClientId;
        } catch (error) {
          this.logger.error(`❌ Error creating client for chatbot:`, error);
          // Try one more time to get client
          const [retryRows] = await pool.query(
            `SELECT id FROM clients 
             WHERE phone_number = ? AND status != 'deleted' 
             LIMIT 1`,
            [normalizedPhone],
          );
          const retryClients = retryRows as any[];
          if (retryClients.length === 0) {
            this.logger.error(`Still no client found after creation attempt`);
            return { shouldSendReply: false };
          }
          clientId = retryClients[0].id;
        }
      } else {
        clientId = clients[0].id;
      }

      // Get conversation context
      let context = await this.getConversationContext(pool, clientId);
      const isFirstMsg = await this.isFirstMessage(pool, clientId);
      
      this.logger.log(`📋 Chatbot context check - isFirstMsg: ${isFirstMsg}, hasContext: ${!!context}, state: ${context?.state || 'none'}`);

      // If first message or no context, ensure conversation exists and initialize context
      if (isFirstMsg || !context) {
        this.logger.log(`🔄 Initializing conversation context (isFirstMsg: ${isFirstMsg}, hasContext: ${!!context})`);
        // Get or create conversation
        const [convRows] = await pool.query(
          `SELECT id FROM conversations 
           WHERE client_id = ? AND status != 'deleted' 
           LIMIT 1`,
          [clientId],
        );

        const conversations = convRows as any[];
        let conversationId: string;

        if (conversations.length > 0) {
          conversationId = conversations[0].id;
        } else {
          // Create new conversation
          conversationId = this.generateUUID();
          await pool.query(
            `INSERT INTO conversations (id, client_id, conversation_state, status)
             VALUES (?, ?, 'initial_menu', 'active')`,
            [conversationId, clientId],
          );
          this.logger.log(`✅ Created new conversation: ${conversationId}`);
        }

        // Initialize or reset context for first message
        if (isFirstMsg) {
          context = {
            conversationId,
            state: 'initial_menu',
          };
          // Update conversation state
          await this.updateConversationState(pool, conversationId, {
            state: 'initial_menu',
          });
        } else if (!context) {
          // Get existing context
          context = await this.getConversationContext(pool, clientId);
        }
      }

      if (!context) {
        this.logger.warn(`❌ No conversation context found for phone: ${phoneNumber}`);
        this.logger.warn(`   Attempting to create context...`);
        // Try to get context one more time
        context = await this.getConversationContext(pool, clientId);
        if (!context) {
          this.logger.error(`❌ Still no context after retry - returning false`);
          return { shouldSendReply: false };
        }
      }

      this.logger.log(`✅ Processing message in state: ${context.state}`);
      this.logger.log(`   Message: "${messageText}"`);
      
      // Process message based on current state
      const result = await this.handleState(
        pool,
        context,
        messageText.trim(),
        clientPhoneNumber,
      );
      
      this.logger.log(`📤 Chatbot result: shouldSendReply=${result.shouldSendReply}, hasReply=${!!result.replyMessage}`);
      if (result.replyMessage) {
        this.logger.log(`   Reply preview: "${result.replyMessage.substring(0, 100)}${result.replyMessage.length > 100 ? '...' : ''}"`);
      }
      
      return result;
    } catch (error: any) {
      this.logger.error('❌ Error processing message:', error);
      this.logger.error(`   Error message: ${error?.message || error}`);
      this.logger.error(`   Error stack: ${error?.stack || 'N/A'}`);
      return { shouldSendReply: false };
    }
  }

  /**
   * Handle message based on conversation state
   */
  private async handleState(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    const normalizedMessage = messageText.toLowerCase().trim();

    switch (context.state) {
      case 'initial_menu':
        // If user sends "hi" or greeting, show menu
        const greetingKeywords = ['hi', 'hello', 'hey', 'start', 'begin', 'menu'];
        if (greetingKeywords.includes(normalizedMessage)) {
          return {
            shouldSendReply: true,
            replyMessage: `Welcome! How would you like to proceed?\n\n1. Continue with chatbot automated reply\n2. Real-time support\n3. Real Time (MCP) - AI Assistant\n\nPlease reply with 1, 2, or 3.`,
          };
        }
        return await this.handleInitialMenu(
          pool,
          context,
          normalizedMessage,
          clientPhoneNumber,
        );

      case 'automation_time_selection':
        return await this.handleTimeSelection(
          pool,
          context,
          messageText,
          clientPhoneNumber,
        );

      case 'automation_query':
        return await this.handleAutomationQuery(
          pool,
          context,
          messageText,
          clientPhoneNumber,
        );

      case 'automation_product_list':
        return await this.handleProductList(
          pool,
          context,
          messageText,
          clientPhoneNumber,
        );

      case 'automation_product_detail':
        return await this.handleProductDetail(
          pool,
          context,
          normalizedMessage,
          clientPhoneNumber,
        );

      case 'realtime_query':
        // In real-time mode, just store the query and switch to manual
        await this.updateConversationState(pool, context.conversationId, {
          state: 'manual',
          userQuery: messageText,
        });
        return {
          shouldSendReply: true,
          replyMessage:
            'Thank you for your query. Our support team will get back to you shortly.',
        };

      case 'mcp_ai_assistant':
        // MCP AI Assistant mode - process questions with AI
        return await this.handleMcpAiQuestion(
          pool,
          context,
          messageText,
          clientPhoneNumber,
        );

      case 'manual':
        // Manual mode - no automated replies
        return { shouldSendReply: false };

      default:
        // Unknown state - reset to initial menu
        await this.updateConversationState(pool, context.conversationId, {
          state: 'initial_menu',
        });
        return await this.handleInitialMenu(
          pool,
          { ...context, state: 'initial_menu' },
          normalizedMessage,
          clientPhoneNumber,
        );
    }
  }

  /**
   * Handle initial menu selection
   */
  private async handleInitialMenu(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    const normalizedMessage = messageText.toLowerCase().trim();
    
    this.logger.log(`🔍 Handling initial menu - Message: "${messageText}", Normalized: "${normalizedMessage}"`);

    // Check for automation selection (exact match for "1" or contains keywords)
    if (
      normalizedMessage === '1' ||
      normalizedMessage.startsWith('1 ') ||
      normalizedMessage.includes('automation') ||
      normalizedMessage.includes('chatbot') ||
      normalizedMessage.includes('bot')
    ) {
      this.logger.log(`✅ User selected automation (option 1)`);
      await this.updateConversationState(pool, context.conversationId, {
        state: 'automation_time_selection',
        selectedMode: 'automation',
      });

      const timeSlots = [
        '9:00 AM - 10:00 AM',
        '10:00 AM - 11:00 AM',
        '11:00 AM - 12:00 PM',
        '2:00 PM - 3:00 PM',
        '3:00 PM - 4:00 PM',
        '4:00 PM - 5:00 PM',
      ];

      let reply = 'Great! Please select a time slot for the call:\n\n';
      timeSlots.forEach((slot, index) => {
        reply += `${index + 1}. ${slot}\n`;
      });
      reply += '\nReply with the number (1-6) or the time slot.';

      return { shouldSendReply: true, replyMessage: reply };
    }

    // Check for real-time support selection (exact match for "2" or contains keywords)
    if (
      normalizedMessage === '2' ||
      normalizedMessage.startsWith('2 ') ||
      (normalizedMessage.includes('realtime') && !normalizedMessage.includes('mcp')) ||
      (normalizedMessage.includes('real-time') && !normalizedMessage.includes('mcp')) ||
      normalizedMessage.includes('support') ||
      normalizedMessage.includes('agent')
    ) {
      this.logger.log(`✅ User selected real-time support (option 2)`);
      await this.updateConversationState(pool, context.conversationId, {
        state: 'realtime_query',
        selectedMode: 'realtime',
      });

      return {
        shouldSendReply: true,
        replyMessage:
          'You have selected real-time support. Please provide your query or question.',
      };
    }

    // Check for MCP AI Assistant selection (exact match for "3" or contains keywords)
    if (
      normalizedMessage === '3' ||
      normalizedMessage.startsWith('3 ') ||
      normalizedMessage.includes('mcp') ||
      (normalizedMessage.includes('realtime') && normalizedMessage.includes('mcp')) ||
      (normalizedMessage.includes('real-time') && normalizedMessage.includes('mcp')) ||
      normalizedMessage.includes('ai assistant') ||
      normalizedMessage.includes('ai-assistant')
    ) {
      this.logger.log(`✅ User selected MCP AI Assistant (option 3)`);
      await this.updateConversationState(pool, context.conversationId, {
        state: 'mcp_ai_assistant',
        selectedMode: 'mcp_ai',
      });

      return {
        shouldSendReply: true,
        replyMessage:
          '🤖 *MCP AI Assistant Activated*\n\nI\'m your AI assistant powered by MCP! I can answer any question you have.\n\nAsk me anything, and I\'ll provide you with helpful information!\n\n*Examples:*\n- "What is artificial intelligence?"\n- "Tell me about the weather"\n- "Explain quantum computing"\n- "What are the latest tech trends?"\n\nGo ahead, ask me anything! 💬',
      };
    }

    // If no valid selection, show menu again
    this.logger.log(`⚠️  Invalid selection in initial menu, showing menu again`);
    return {
      shouldSendReply: true,
      replyMessage: `Welcome! How would you like to proceed?\n\n1. Continue with chatbot automated reply\n2. Real-time support\n3. Real Time (MCP) - AI Assistant\n\nPlease reply with 1, 2, or 3.`,
    };
  }

  /**
   * Handle time slot selection
   */
  private async handleTimeSelection(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    const timeSlots = [
      '9:00 AM - 10:00 AM',
      '10:00 AM - 11:00 AM',
      '11:00 AM - 12:00 PM',
      '2:00 PM - 3:00 PM',
      '3:00 PM - 4:00 PM',
      '4:00 PM - 5:00 PM',
    ];

    // Check if user selected by number
    const numberMatch = messageText.match(/^(\d+)$/);
    if (numberMatch) {
      const selectedIndex = parseInt(numberMatch[1], 10) - 1;
      if (selectedIndex >= 0 && selectedIndex < timeSlots.length) {
        const selectedSlot = timeSlots[selectedIndex];
        await this.updateConversationState(pool, context.conversationId, {
          state: 'automation_query',
          selectedTimeSlot: selectedSlot,
        });

        return {
          shouldSendReply: true,
          replyMessage:
            `Thank you! You selected: ${selectedSlot}\n\nPlease provide your query or the product you're interested in.`,
        };
      }
    }

    // Check if user typed the time slot directly
    for (const slot of timeSlots) {
      if (messageText.toLowerCase().includes(slot.toLowerCase())) {
        await this.updateConversationState(pool, context.conversationId, {
          state: 'automation_query',
          selectedTimeSlot: slot,
        });

        return {
          shouldSendReply: true,
          replyMessage:
            `Thank you! You selected: ${slot}\n\nPlease provide your query or the product you're interested in.`,
        };
      }
    }

    // Invalid selection - show menu again
    let reply = 'Please select a valid time slot:\n\n';
    timeSlots.forEach((slot, index) => {
      reply += `${index + 1}. ${slot}\n`;
    });
    reply += '\nReply with the number (1-6) or the time slot.';

    return { shouldSendReply: true, replyMessage: reply };
  }

  /**
   * Handle automation query - ask for product or query
   */
  private async handleAutomationQuery(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    this.logger.log(`🔍 Handling automation query - Message: "${messageText}"`);
    
    // Store the query
    await this.updateConversationState(pool, context.conversationId, {
      userQuery: messageText,
    });

    // Get products
    const products = await this.getProducts();
    this.logger.log(`📦 Found ${products.length} product(s) in database`);

    if (products.length === 0) {
      // No products available
      this.logger.log(`⚠️  No products available, sending fallback message`);
      return {
        shouldSendReply: true,
        replyMessage:
          'Thank you for your query. Our team will contact you at the selected time.',
      };
    }

    // Check if user mentioned a product
    const foundProduct = await this.findProductByName(messageText);

    if (foundProduct) {
      // Show product details
      await this.updateConversationState(pool, context.conversationId, {
        state: 'automation_product_detail',
        currentProductId: foundProduct.id,
      });

      let reply = `*${foundProduct.name}*\n\n${foundProduct.description}\n\n`;
      reply +=
        'Type "back" to see other products, or type another product name for more information.';

      return { shouldSendReply: true, replyMessage: reply };
    }

    // Show product list
    await this.updateConversationState(pool, context.conversationId, {
      state: 'automation_product_list',
    });

    this.logger.log(`✅ Showing product list with ${products.length} product(s)`);
    
    let reply = 'Here are our available products:\n\n';
    products.forEach((product, index) => {
      reply += `${index + 1}. ${product.name}\n`;
    });
    reply +=
      '\nType the product name or number to see details. Type "back" to go back.';

    this.logger.log(`📤 Product list reply: "${reply.substring(0, 100)}${reply.length > 100 ? '...' : ''}"`);
    return { shouldSendReply: true, replyMessage: reply };
  }

  /**
   * Handle product list navigation
   */
  private async handleProductList(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    const normalizedMessage = messageText.toLowerCase().trim();

    // Check for "back" command
    if (normalizedMessage === 'back' || normalizedMessage === 'go back') {
      await this.updateConversationState(pool, context.conversationId, {
        state: 'automation_query',
        currentProductId: undefined,
      });

      return {
        shouldSendReply: true,
        replyMessage:
          'Please provide your query or the product you\'re interested in.',
      };
    }

    // Check if user selected by number
    const products = await this.getProducts();
    const numberMatch = messageText.match(/^(\d+)$/);
    if (numberMatch) {
      const selectedIndex = parseInt(numberMatch[1], 10) - 1;
      if (selectedIndex >= 0 && selectedIndex < products.length) {
        const selectedProduct = products[selectedIndex];
        await this.updateConversationState(pool, context.conversationId, {
          state: 'automation_product_detail',
          currentProductId: selectedProduct.id,
        });

        let reply = `*${selectedProduct.name}*\n\n${selectedProduct.description}\n\n`;
        reply +=
          'Type "back" to see other products, or type another product name for more information.';

        return { shouldSendReply: true, replyMessage: reply };
      }
    }

    // Try to find product by name
    const foundProduct = await this.findProductByName(messageText);

    if (foundProduct) {
      await this.updateConversationState(pool, context.conversationId, {
        state: 'automation_product_detail',
        currentProductId: foundProduct.id,
      });

      let reply = `*${foundProduct.name}*\n\n${foundProduct.description}\n\n`;
      reply +=
        'Type "back" to see other products, or type another product name for more information.';

      return { shouldSendReply: true, replyMessage: reply };
    }

    // Invalid selection - show list again
    let reply = 'Please select a valid product:\n\n';
    products.forEach((product, index) => {
      reply += `${index + 1}. ${product.name}\n`;
    });
    reply +=
      '\nType the product name or number to see details. Type "back" to go back.';

    return { shouldSendReply: true, replyMessage: reply };
  }

  /**
   * Handle product detail view
   */
  private async handleProductDetail(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    const normalizedMessage = messageText.toLowerCase().trim();

    // Check for "back" command
    if (normalizedMessage === 'back' || normalizedMessage === 'go back') {
      await this.updateConversationState(pool, context.conversationId, {
        state: 'automation_product_list',
        currentProductId: undefined,
      });

      const products = await this.getProducts();
      let reply = 'Here are our available products:\n\n';
      products.forEach((product, index) => {
        reply += `${index + 1}. ${product.name}\n`;
      });
      reply +=
        '\nType the product name or number to see details. Type "back" to go back.';

      return { shouldSendReply: true, replyMessage: reply };
    }

    // Try to find another product
    const foundProduct = await this.findProductByName(messageText);

    if (foundProduct) {
      await this.updateConversationState(pool, context.conversationId, {
        currentProductId: foundProduct.id,
      });

      let reply = `*${foundProduct.name}*\n\n${foundProduct.description}\n\n`;
      reply +=
        'Type "back" to see other products, or type another product name for more information.';

      return { shouldSendReply: true, replyMessage: reply };
    }

    return { shouldSendReply: false };
  }

  /**
   * Handle MCP AI Assistant questions
   */
  private async handleMcpAiQuestion(
    pool: mysql.Pool,
    context: ConversationContext,
    messageText: string,
    clientPhoneNumber: string,
  ): Promise<{ shouldSendReply: boolean; replyMessage?: string }> {
    this.logger.log(`🤖 Handling MCP AI Assistant question: "${messageText}"`);

    // Check if user wants to exit
    const normalizedMessage = messageText.toLowerCase().trim();
    if (
      normalizedMessage === 'exit' ||
      normalizedMessage === 'quit' ||
      normalizedMessage === 'back' ||
      normalizedMessage === 'menu' ||
      normalizedMessage === 'start over'
    ) {
      await this.updateConversationState(pool, context.conversationId, {
        state: 'initial_menu',
        selectedMode: undefined,
      });

      return {
        shouldSendReply: true,
        replyMessage:
          'Returning to main menu. Send "hi" to start again.\n\n1. Continue with chatbot automated reply\n2. Real-time support\n3. Real Time (MCP) - AI Assistant',
      };
    }

    // Store the question
    await this.updateConversationState(pool, context.conversationId, {
      userQuery: messageText,
    });

    // Process question with AI
    // In a real implementation, this would call an AI API (OpenAI, Anthropic, etc.)
    // For now, we'll use a placeholder that can be easily replaced
    
    try {
      const aiResponse = await this.processQuestionWithAI(messageText);
      
      return {
        shouldSendReply: true,
        replyMessage: aiResponse,
      };
    } catch (error) {
      this.logger.error(`❌ Error processing AI question: ${error}`);
    return {
      shouldSendReply: true,
      replyMessage:
          'I apologize, but I encountered an error processing your question. Please try again or type "exit" to return to the main menu.',
      };
    }
  }

  /**
   * Process question with AI
   * This method can be extended to call real AI APIs
   */
  private async processQuestionWithAI(question: string): Promise<string> {
    this.logger.log(`🔍 Processing question with AI: "${question}"`);

    // Check for OpenAI API key - trim whitespace and check if actually set
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();

    // Debug logging - more detailed
    this.logger.log(`🔑 Environment Variable Check:`);
    this.logger.log(`   OPENAI_API_KEY: ${openaiKey ? `✅ Found (${openaiKey.substring(0, Math.min(10, openaiKey.length))}...)` : '❌ NOT FOUND or EMPTY'}`);
    this.logger.log(`   ANTHROPIC_API_KEY: ${anthropicKey ? `✅ Found (${anthropicKey.substring(0, Math.min(10, anthropicKey.length))}...)` : '❌ NOT FOUND or EMPTY'}`);
    this.logger.log(`   OPENAI_MODEL: ${process.env.OPENAI_MODEL || 'gpt-3.5-turbo (default)'}`);
    
    // If OpenAI is configured, use it
    if (openaiKey && openaiKey.length > 0) {
      this.logger.log(`🤖 Attempting to use OpenAI...`);
      try {
        const result = await this.processWithOpenAI(question, openaiKey);
        this.logger.log(`✅ OpenAI response generated successfully`);
        return result;
      } catch (error: any) {
        this.logger.error(`❌ OpenAI error: ${error?.message || error}`);
        this.logger.error(`   Error details: ${JSON.stringify(error, null, 2)}`);
        // Fall through to try Anthropic or placeholder
      }
    }

    // If Anthropic is configured, use it
    if (anthropicKey && anthropicKey.length > 0) {
      this.logger.log(`🤖 Attempting to use Anthropic...`);
      try {
        const result = await this.processWithAnthropic(question, anthropicKey);
        this.logger.log(`✅ Anthropic response generated successfully`);
        return result;
      } catch (error: any) {
        this.logger.error(`❌ Anthropic error: ${error?.message || error}`);
        this.logger.error(`   Error details: ${JSON.stringify(error, null, 2)}`);
        // Fall through to placeholder
      }
    }

    // Placeholder response (can be replaced with real AI)
    this.logger.warn(`⚠️  No valid API keys found, using placeholder response`);
    return this.getPlaceholderAIResponse(question);
  }

  /**
   * Process with OpenAI
   */
  private async processWithOpenAI(question: string, apiKey: string): Promise<string> {
    // Dynamic import to avoid requiring OpenAI package if not installed
    try {
      this.logger.log(`📦 Attempting to import OpenAI package...`);
      // @ts-ignore - Dynamic import, package may not be in TypeScript's resolution
      const { default: OpenAI } = await import('openai');
      this.logger.log(`✅ OpenAI package imported successfully`);
      
      this.logger.log(`🔧 Creating OpenAI client...`);
      const openai = new OpenAI({ apiKey });
      this.logger.log(`✅ OpenAI client created`);
      
      const model = process.env.OPENAI_MODEL || 'gpt-3.5-turbo';
      this.logger.log(`📤 Sending request to OpenAI with model: ${model}`);

      const completion = await openai.chat.completions.create({
        model: model,
        messages: [
          {
            role: 'system',
            content:
              'You are a knowledgeable and helpful AI assistant. Your goal is to provide accurate, informative, and comprehensive answers to any question asked. ' +
              'You have access to a wide range of knowledge and should use it to provide detailed, useful responses. ' +
              'When answering questions:\n' +
              '- Provide clear, well-structured answers\n' +
              '- Include relevant details and context\n' +
              '- If a term might have multiple meanings (like "Genai" which could mean "Generative AI"), explain the most likely interpretation\n' +
              '- Be helpful and informative, not overly cautious\n' +
              '- Use examples when helpful\n' +
              '- Keep responses conversational but informative\n' +
              'Answer questions thoroughly and helpfully.',
          },
          {
            role: 'user',
            content: question,
          },
        ],
        max_tokens: 1000,
        temperature: 0.8,
      });

      this.logger.log(`✅ Received response from OpenAI`);
      const response = completion.choices[0]?.message?.content || 'I apologize, but I couldn\'t generate a response.';
      
      return `🤖 *AI Assistant Response*\n\n${response}\n\n_Ask me another question, or type "exit" to return to the main menu._`;
    } catch (error: any) {
      this.logger.error(`❌ OpenAI processing error: ${error?.message || error}`);
      this.logger.error(`   Error type: ${error?.constructor?.name || 'Unknown'}`);
      this.logger.error(`   Error stack: ${error?.stack || 'No stack trace'}`);
      if (error?.response) {
        this.logger.error(`   API Response: ${JSON.stringify(error.response, null, 2)}`);
      }
      throw error;
    }
  }

  /**
   * Process with Anthropic Claude
   */
  private async processWithAnthropic(question: string, apiKey: string): Promise<string> {
    // Dynamic import to avoid requiring Anthropic package if not installed
    try {
      // @ts-ignore - Dynamic import, package may not be in TypeScript's resolution
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const anthropic = new Anthropic({ apiKey });

      const message = await anthropic.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-3-haiku-20240307',
        max_tokens: 500,
        messages: [
          {
            role: 'user',
            content: question,
          },
        ],
      });

      const response = message.content[0]?.type === 'text' 
        ? message.content[0].text 
        : 'I apologize, but I couldn\'t generate a response.';
      
      return `🤖 *AI Assistant Response*\n\n${response}\n\n_Ask me another question, or type "exit" to return to the main menu._`;
    } catch (error) {
      this.logger.error(`Anthropic processing error: ${error}`);
      throw error;
    }
  }

  /**
   * Placeholder AI response (used when no AI API is configured)
   */
  private getPlaceholderAIResponse(question: string): string {
    const responses = [
      `🤖 *AI Assistant Response*\n\nI understand you're asking: "${question}"\n\n*Note:* AI processing is currently using a placeholder. To enable real AI responses:\n\n1. Add OPENAI_API_KEY to your .env file, OR\n2. Add ANTHROPIC_API_KEY to your .env file\n\nOnce configured, I'll be able to provide intelligent answers to your questions!\n\n_Ask me another question, or type "exit" to return to the main menu._`,
      
      `🤖 *AI Assistant Response*\n\nThank you for your question: "${question}"\n\nI'm currently running in placeholder mode. To get real AI-powered answers:\n\n• Set up OpenAI API key: OPENAI_API_KEY=sk-...\n• Or set up Anthropic API key: ANTHROPIC_API_KEY=sk-ant-...\n\nAfter adding the API key to your .env file and restarting, I'll be able to answer your questions intelligently!\n\n_Ask me another question, or type "exit" to return to the main menu._`,
    ];

    // Return a random placeholder response
    return responses[Math.floor(Math.random() * responses.length)];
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

