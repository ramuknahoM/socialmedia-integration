import { Injectable, BadRequestException } from '@nestjs/common';
// The following import may have been incorrect or caused linting errors; 
// Remove 'messagingApi' if not actually used, as it does not exist in @line/bot-sdk.
import { Client, ClientConfig, MessageAPIResponseBase } from '@line/bot-sdk';
import axios from 'axios';

export interface LineMessageResponse {
  messageId: string;
  response: MessageAPIResponseBase;
}

@Injectable()
export class LineService {
  private client: Client;
  private channelAccessToken: string;
  private channelSecret: string;

  constructor() {
    this.channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN || '';
    this.channelSecret = process.env.LINE_CHANNEL_SECRET || '';

    if (!this.channelAccessToken) {
      throw new BadRequestException(
        'LINE_CHANNEL_ACCESS_TOKEN environment variable is required',
      );
    }

    if (!this.channelSecret) {
      throw new BadRequestException(
        'LINE_CHANNEL_SECRET environment variable is required',
      );
    }

    const config: ClientConfig = {
      channelAccessToken: this.channelAccessToken,
      channelSecret: this.channelSecret,
    };

    try {
      this.client = new Client(config);
    } catch (error) {
      throw new BadRequestException(
        `Failed to initialize LINE client: ${error.message}`,
      );
    }
  }

  /**
   * Check if identifier is a phone number (digits only, may start with +)
   */
  private isPhoneNumber(identifier: string): boolean {
    // Remove + and check if all digits
    const cleaned = identifier.replace(/^\+/, '').replace(/\D/g, '');
    // Phone numbers are typically 7-15 digits
    return cleaned.length >= 7 && cleaned.length <= 15 && /^\d+$/.test(cleaned);
  }

  /**
   * Check if identifier is a LINE User ID (starts with U, typically 32-33 characters)
   * LINE User IDs are base64-encoded and can vary in length
   */
  private isLineUserId(identifier: string): boolean {
    // LINE User IDs start with 'U' and are typically 30-33 characters
    // Accept any string starting with 'U' that's at least 30 chars (to avoid false positives)
    return identifier.startsWith('U') && identifier.length >= 30 && identifier.length <= 35;
  }

  /**
   * Get LINE User ID from phone number (requires LineMessageDbService)
   * This is a helper method that can be called from controller
   */
  async getUserIdFromPhone(phoneNumber: string, messageDbService?: any): Promise<string | null> {
    if (messageDbService && typeof messageDbService.getUserIdFromPhoneNumber === 'function') {
      return await messageDbService.getUserIdFromPhoneNumber(phoneNumber);
    }
    return null;
  }

  /**
   * Send text message (supports both User ID and phone number)
   * If phone number is provided, it will:
   * 1. Try to lookup User ID from database
   * 2. If found, use regular Messaging API
   * 3. If not found, try Notification Messages API (may require approval)
   */
  async sendTextMessage(
    userIdOrPhone: string,
    message: string,
    messageDbService?: any,
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE TEXT MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userIdOrPhone);
      console.log('Message:', message);
      console.log('Sending...');

      let result: MessageAPIResponseBase | null = null;
      let actualUserId = userIdOrPhone;

      // Check if it's a phone number
      if (this.isPhoneNumber(userIdOrPhone)) {
        console.log('📱 Detected phone number, looking up User ID...');
        
        // First, try to get User ID from database (if user has messaged before)
        let lineUserId: string | null = null;
        if (messageDbService && typeof messageDbService.getUserIdFromPhoneNumber === 'function') {
          lineUserId = await messageDbService.getUserIdFromPhoneNumber(userIdOrPhone);
          if (lineUserId) {
            console.log(`   ✅ Found User ID in database: ${lineUserId.substring(0, 8)}...`);
            // Use the found User ID with regular Messaging API
            result = await this.client.pushMessage(lineUserId, {
              type: 'text',
              text: message,
            });
            actualUserId = lineUserId;
          }
        }

        // If User ID not found, provide helpful error
        if (!lineUserId) {
          console.log('   ❌ User ID not found in database');
          throw new Error(
            `Cannot send message to phone number ${userIdOrPhone} because User ID is not found. ` +
            `\n\nTo send messages via phone number:` +
            `\n1. User must first send a message to your LINE bot` +
            `\n2. System will automatically store their User ID` +
            `\n3. Then you can use phone number to send messages (system will lookup User ID)` +
            `\n\nAlternative: Use LINE User ID directly (starts with U, 33 characters)` +
            `\nGet User ID from webhook when user sends first message, or check database.`
          );
        }
      } else if (this.isLineUserId(userIdOrPhone)) {
        // Regular LINE User ID
        console.log('👤 Detected LINE User ID, using regular Messaging API...');
        result = await this.client.pushMessage(userIdOrPhone, {
          type: 'text',
          text: message,
        });
        actualUserId = userIdOrPhone;
      } else {
        throw new Error(
          `Invalid identifier format. Expected LINE User ID (starts with U, 30-35 chars) or phone number (7-15 digits). ` +
          `Got: ${userIdOrPhone} (length: ${userIdOrPhone.length})`
        );
      }

      // Ensure result is set
      if (!result) {
        throw new Error('Failed to send message: No result from LINE API');
      }

      // Extract message ID from response
      const messageId = (result as MessageAPIResponseBase & any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       (result as any).requestId ||
                       Date.now().toString();

      console.log('✅ Message sent successfully!');
      console.log(`   Message ID: ${messageId}`);
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE MESSAGE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE message: ${error.message}`);
    }
  }

  /**
   * Send image message
   */
  async sendImageMessage(
    userId: string,
    imageUrl: string,
    previewUrl?: string,
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE IMAGE MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userId);
      console.log('Image URL:', imageUrl);
      console.log('Preview URL:', previewUrl || imageUrl);
      console.log('Sending...');

      const result = await this.client.pushMessage(userId, {
        type: 'image',
        originalContentUrl: imageUrl,
        previewImageUrl: previewUrl || imageUrl,
      });

      // Extract message ID from response
      const messageId = (result as any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       Date.now().toString();

      console.log('✅ Image sent successfully!');
      
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE IMAGE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE image: ${error.message}`);
    }
  }

  /**
   * Send buttons template message
   */
  async sendButtonsMessage(
    userId: string,
    message: string,
    actions: Array<{
      type: 'message' | 'uri' | 'postback';
      label: string;
      text?: string;
      uri?: string;
      data?: string;
    }>,
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE BUTTONS MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userId);
      console.log('Message:', message);
      console.log('Actions:', actions.length);
      console.log('Sending...');

      const result = await this.client.pushMessage(userId, {
        type: 'template',
        altText: message,
        template: {
          type: 'buttons',
          text: message,
          actions: actions.map((action) => {
            if (action.type === 'message') {
              return {
                type: 'message',
                label: action.label,
                text: action.text || action.label,
              };
            } else if (action.type === 'uri') {
              return {
                type: 'uri',
                label: action.label,
                uri: action.uri || '',
              };
            } else {
              return {
                type: 'postback',
                label: action.label,
                data: action.data || action.label,
              };
            }
          }),
        },
      });

      // Extract message ID from response
      const messageId = (result as any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       Date.now().toString();

      console.log('✅ Buttons message sent successfully!');
      
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE BUTTONS');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE buttons: ${error.message}`);
    }
  }

  /**
   * Send flex message
   */
  async sendFlexMessage(
    userId: string,
    flex: any,
    altText?: string,
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE FLEX MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userId);
      console.log('Alt Text:', altText || 'Flex message');
      console.log('Sending...');

      const result = await this.client.pushMessage(userId, {
        type: 'flex',
        altText: altText || 'Flex message',
        contents: flex,
      });

      // Extract message ID from response
      const messageId = (result as any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       Date.now().toString();

      console.log('✅ Flex message sent successfully!');
      
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE FLEX MESSAGE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE flex message: ${error.message}`);
    }
  }

  /**
   * Send carousel template
   */
  async sendCarouselTemplate(
    userId: string,
    altText: string,
    columns: any[],
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE CAROUSEL TEMPLATE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userId);
      console.log('Alt Text:', altText);
      console.log('Columns:', columns.length);
      console.log('Sending...');

      const result = await this.client.pushMessage(userId, {
        type: 'template',
        altText,
        template: {
          type: 'carousel',
          columns: columns,
        },
      });

      // Extract message ID from response
      const messageId = (result as any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       Date.now().toString();

      console.log('✅ Carousel template sent successfully!');
      
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE CAROUSEL');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE carousel: ${error.message}`);
    }
  }

  /**
   * Send confirm template
   */
  async sendConfirmTemplate(
    userId: string,
    altText: string,
    text: string,
    actions: Array<{ type: 'message' | 'postback'; label: string; text?: string; data?: string }>,
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE CONFIRM TEMPLATE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userId);
      console.log('Text:', text);
      console.log('Sending...');

      const result = await this.client.pushMessage(userId, {
        type: 'template',
        altText,
        template: {
          type: 'confirm',
          text,
          actions: actions.map((action) => {
            if (action.type === 'message') {
              return {
                type: 'message',
                label: action.label,
                text: action.text || action.label,
              };
            } else {
              return {
                type: 'postback',
                label: action.label,
                data: action.data || action.label,
              };
            }
          }),
        },
      });

      // Extract message ID from response
      const messageId = (result as any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       Date.now().toString();

      console.log('✅ Confirm template sent successfully!');
      
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE CONFIRM TEMPLATE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE confirm template: ${error.message}`);
    }
  }

  /**
   * Send image carousel template
   */
  async sendImageCarouselTemplate(
    userId: string,
    altText: string,
    columns: any[],
  ): Promise<LineMessageResponse> {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING LINE IMAGE CAROUSEL TEMPLATE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', userId);
      console.log('Alt Text:', altText);
      console.log('Columns:', columns.length);
      console.log('Sending...');

      const result = await this.client.pushMessage(userId, {
        type: 'template',
        altText,
        template: {
          type: 'image_carousel',
          columns: columns,
        },
      });

      // Extract message ID from response
      const messageId = (result as any).sentMessages?.[0]?.id || 
                       (result as any).messageId || 
                       Date.now().toString();

      console.log('✅ Image carousel template sent successfully!');
      
      console.log('='.repeat(60) + '\n');
      return { messageId, response: result };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING LINE IMAGE CAROUSEL');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send LINE image carousel: ${error.message}`);
    }
  }

  /**
   * Get LINE client instance (for webhook signature verification)
   */
  getClient(): Client {
    return this.client;
  }

  /**
   * Get user profile (display name, picture URL, status message) from LINE API
   */
  async getUserProfile(userId: string): Promise<{ displayName: string; pictureUrl?: string; statusMessage?: string } | null> {
    try {
      const profile = await this.client.getProfile(userId);
      return {
        displayName: profile.displayName || userId,
        pictureUrl: profile.pictureUrl,
        statusMessage: profile.statusMessage,
      };
    } catch (error: any) {
      console.error(`❌ Error fetching LINE user profile for ${userId}:`, error.message);
      // Return null if user profile cannot be fetched (e.g., user blocked the bot)
      return null;
    }
  }
}

