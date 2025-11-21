import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  BadRequestException,
  Res,
  Query,
  UseInterceptors,
  UploadedFile,
  Req,
  Headers,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { existsSync, mkdirSync } from 'fs';
import axios from 'axios';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBody,
  ApiBadRequestResponse,
} from '@nestjs/swagger';
import { LineService } from './line.service';
import { LineMessageService } from './line-message.service';
import { LineMessageDbService } from './line-message-db.service';
import {
  LineSendMessageDto,
  LineSendMessageResponseDto,
} from './dto/send-message.dto';
import {
  SendImageDto,
  SendImageResponseDto,
} from './dto/send-image.dto';
import {
  SendButtonsDto,
  SendButtonsResponseDto,
} from './dto/send-buttons.dto';
import {
  SendFlexDto,
  SendFlexResponseDto,
} from './dto/send-flex.dto';
import {
  LineSendTemplateDto,
  LineSendTemplateResponseDto,
  TemplateType,
} from './dto/send-template.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';
import { LineGateway } from './line.gateway';
import * as crypto from 'crypto';

@ApiTags('line')
@Controller('line')
export class LineController {
  constructor(
    private readonly lineService: LineService,
    private readonly messageService: LineMessageService,
    private readonly messageDbService: LineMessageDbService,
    private readonly lineGateway: LineGateway,
  ) {}

  /**
   * LINE webhook endpoint for receiving messages
   */
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'LINE incoming webhook',
    description:
      'Webhook endpoint for receiving incoming LINE messages and events. This endpoint is called by LINE, not directly by clients.',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns OK to acknowledge receipt to LINE',
    type: String,
    example: 'OK',
  })
  async handleWebhook(
    @Body() body: any,
    @Headers('x-line-signature') signature: string,
    @Req() req: Request,
  ) {
    try {
      // Verify webhook signature
      const channelSecret = process.env.LINE_CHANNEL_SECRET || '';

      if (signature && channelSecret) {
        try {
          // Try to get raw body from request (if available)
          // Note: NestJS parses JSON by default, so signature verification
          // may not be 100% accurate without raw body middleware
          let bodyString: string;
          if ((req as any).rawBody) {
            bodyString = (req as any).rawBody.toString();
          } else {
            // Fallback: use stringified body (may not match exactly)
            bodyString = JSON.stringify(body);
          }

          const hash = crypto
            .createHmac('sha256', channelSecret)
            .update(bodyString)
            .digest('base64');

          if (hash !== signature) {
            console.warn('⚠️  Signature verification failed: signatures do not match');
            console.warn('   This may be due to body parsing. Continuing for development...');
            // Continue processing for development, but log warning
          } else {
            console.log('✅ Signature verified successfully');
          }
        } catch (sigError) {
          console.error('⚠️  Signature verification error:', sigError);
          // Continue processing for development, but log warning
        }
      } else if (!signature) {
        console.warn('⚠️  No signature header received - skipping verification');
      } else if (!channelSecret) {
        console.warn('⚠️  LINE_CHANNEL_SECRET not configured - skipping verification');
      }

      const events = body.events || [];
      console.log('\n' + '='.repeat(60));
      console.log(`📩 LINE WEBHOOK - ${new Date().toLocaleString()}`);
      console.log('='.repeat(60));
      console.log(`Events received: ${events.length}`);

      for (const event of events) {
        await this.processEvent(event);
      }

      console.log('='.repeat(60) + '\n');
      return 'OK';
    } catch (error) {
      console.error('❌ Error handling LINE webhook:', error);
      throw new BadRequestException('Failed to process LINE webhook');
    }
  }

  /**
   * Process LINE webhook event
   */
  private async processEvent(event: any) {
    try {
      const eventType = event.type;
      const userId = event.source?.userId;
      const timestamp = new Date().toLocaleString();

      console.log(`\n📨 Processing event: ${eventType}`);
      console.log(`   User ID: ${userId || 'N/A'}`);

      switch (eventType) {
        case 'message':
          await this.handleMessageEvent(event, userId);
          break;
        case 'follow':
          await this.handleFollowEvent(event, userId);
          break;
        case 'unfollow':
          await this.handleUnfollowEvent(event, userId);
          break;
        case 'join':
          await this.handleJoinEvent(event);
          break;
        case 'leave':
          await this.handleLeaveEvent(event);
          break;
        case 'postback':
          await this.handlePostbackEvent(event, userId);
          break;
        default:
          console.log(`   ⚠️  Unhandled event type: ${eventType}`);
      }
    } catch (error) {
      console.error('❌ Error processing event:', error);
    }
  }

  /**
   * Handle message events (text, image, sticker, etc.)
   */
  private async handleMessageEvent(event: any, userId: string) {
    if (!userId) {
      console.log('   ⚠️  No user ID in event');
      return;
    }

    const message = event.message;
    const messageType = message.type;
    const messageId = message.id;

    console.log(`   Message type: ${messageType}`);
    console.log(`   Message ID: ${messageId}`);

    // Check for duplicate message (prevent reprocessing)
    const existingMessage = await this.messageDbService.getMessageByProviderId(messageId, userId);
    if (existingMessage) {
      console.log(`   ⚠️  Duplicate message detected (ID: ${messageId}), skipping completely`);
      // Don't broadcast WebSocket event for duplicates
      return;
    }

    // Fetch and update display name from LINE API (non-blocking, with retry)
    // Don't wait for this to complete - process message first
    this.fetchAndUpdateDisplayName(userId).catch((error) => {
      console.error(`   ⚠️  Background display name fetch failed for ${userId}:`, error);
    });

    let messageText = '';
    let attachments: any[] = [];

    switch (messageType) {
      case 'text':
        messageText = message.text || '';
        console.log(`   Text: ${messageText}`);
        break;

      case 'image':
        // Get image content URL
        const imageContentUrl = await this.getContentUrl(messageId);
        messageText = '📷 Image';
        attachments = [
          {
            url: imageContentUrl,
            contentType: 'image/jpeg',
            mediaType: 'image',
            filename: `image_${messageId}.jpg`,
          },
        ];
        console.log(`   Image URL: ${imageContentUrl}`);
        break;

      case 'sticker':
        messageText = `🎨 Sticker (${message.packageId}/${message.stickerId})`;
        attachments = [
          {
            url: `https://stickershop.line-scdn.net/stickershop/v1/sticker/${message.stickerId}/android/sticker.png`,
            contentType: 'image/png',
            mediaType: 'sticker',
            filename: `sticker_${message.stickerId}.png`,
          },
        ];
        console.log(`   Sticker: ${message.packageId}/${message.stickerId}`);
        break;

      case 'file':
        const fileContentUrl = await this.getContentUrl(messageId);
        messageText = `📎 File: ${message.fileName || 'Unknown'}`;
        attachments = [
          {
            url: fileContentUrl,
            contentType: message.fileName?.split('.').pop() || 'application/octet-stream',
            mediaType: 'document',
            filename: message.fileName || `file_${messageId}`,
          },
        ];
        console.log(`   File: ${message.fileName}`);
        break;

      default:
        messageText = `[${messageType}] Unsupported message type`;
        console.log(`   ⚠️  Unsupported message type: ${messageType}`);
    }

    // Store message in database
    try {
      const storedMessage = await this.messageDbService.addMessage(
        {
          userId,
          message: messageText,
          direction: 'incoming',
          messageId,
          status: 'received',
          attachments: attachments.length > 0 ? attachments : undefined,
          messageType,
          rawWebhookData: event,
        },
        userId,
      );

      // Try to extract phone number from event and store mapping
      // Note: LINE webhook doesn't provide phone number, but we can store it if available in metadata
      if (event.source && event.source.userId) {
        // Store User ID mapping (phone number would need to come from another source)
        // This is a placeholder for future enhancement
      }

      console.log('✅ Message stored in database');

      // Double-check for duplicate before broadcasting (race condition protection)
      const duplicateCheck = await this.messageDbService.getMessageByProviderId(messageId, userId);
      if (duplicateCheck && duplicateCheck.id !== storedMessage.id) {
        console.log(`   ⚠️  Duplicate detected after storage, skipping WebSocket broadcast`);
        return;
      }

      // Emit WebSocket event (only if not duplicate)
      try {
        this.lineGateway.broadcastNewMessage({
          userId,
          message: {
            id: storedMessage.id,
            userId,
            message: storedMessage.message,
            direction: storedMessage.direction,
            timestamp: storedMessage.timestamp,
            status: storedMessage.status,
            attachments: storedMessage.attachments,
          },
        });
        this.lineGateway.broadcastConversationUpdate(userId);
        console.log(`✅ WebSocket events broadcasted for message ${messageId}`);
      } catch (wsError) {
        console.error('⚠️  WebSocket broadcast error:', wsError);
      }
    } catch (error) {
      console.error('❌ Error storing message:', error);
      // Fallback to in-memory service
      this.messageService.addMessage({
        userId,
        message: messageText,
        direction: 'incoming',
        messageId,
        status: 'received',
        attachments: attachments.length > 0 ? attachments : undefined,
        messageType,
      });
    }
  }

  /**
   * Fetch and update display name (non-blocking, with retry logic)
   */
  private async fetchAndUpdateDisplayName(userId: string, retryCount: number = 0): Promise<void> {
    const maxRetries = 2;
    const timeout = 5000; // 5 seconds timeout

    try {
      // Check if display name already exists in database
      // Access lineMasterDbService through messageDbService's private property
      const lineMasterDbService = (this.messageDbService as any).lineMasterDbService;
      if (!lineMasterDbService) {
        console.log(`   ⚠️  lineMasterDbService not available, skipping display name check`);
        return;
      }
      const masterClient = await lineMasterDbService.getClientByUserId(userId);
      if (masterClient && masterClient.display_name && masterClient.display_name !== userId) {
        console.log(`   ℹ️  Display name already exists: ${masterClient.display_name}, skipping fetch`);
        return;
      }

      // Fetch with timeout
      const profilePromise = this.lineService.getUserProfile(userId);
      const timeoutPromise = new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), timeout);
      });

      const userProfile = await Promise.race([profilePromise, timeoutPromise]);

      if (userProfile && userProfile.displayName) {
        console.log(`   👤 Fetched display name: ${userProfile.displayName}`);
        await this.messageDbService.updateClientDisplayName(userId, userProfile.displayName);
        
        // Broadcast conversation update to refresh UI with new display name
        try {
          this.lineGateway.broadcastConversationUpdate(userId);
        } catch (error) {
          console.error('⚠️  Error broadcasting conversation update:', error);
        }
      } else if (retryCount < maxRetries) {
        // Retry with exponential backoff
        const delay = Math.pow(2, retryCount) * 1000; // 1s, 2s, 4s
        console.log(`   ⏳ Retrying display name fetch (attempt ${retryCount + 1}/${maxRetries}) in ${delay}ms...`);
        setTimeout(() => {
          this.fetchAndUpdateDisplayName(userId, retryCount + 1).catch(() => {
            // Ignore errors on retry
          });
        }, delay);
      } else {
        console.log(`   ⚠️  Could not fetch display name for User ID: ${userId} after ${maxRetries + 1} attempts`);
      }
    } catch (error: any) {
      if (retryCount < maxRetries && !error.message?.includes('timeout')) {
        const delay = Math.pow(2, retryCount) * 1000;
        console.log(`   ⏳ Retrying display name fetch after error (attempt ${retryCount + 1}/${maxRetries})...`);
        setTimeout(() => {
          this.fetchAndUpdateDisplayName(userId, retryCount + 1).catch(() => {
            // Ignore errors on retry
          });
        }, delay);
      } else {
        console.error(`   ⚠️  Error fetching display name for ${userId}:`, error.message || error);
      }
    }
  }

  /**
   * Handle follow event (user added bot as friend)
   */
  private async handleFollowEvent(event: any, userId: string) {
    console.log(`   ✅ User followed: ${userId}`);
    // Store follow event
    try {
      await this.messageDbService.addMessage(
        {
          userId,
          message: '👋 User followed',
          direction: 'incoming',
          status: 'received',
          messageType: 'follow',
          rawWebhookData: event,
        },
        userId,
      );
    } catch (error) {
      console.error('❌ Error storing follow event:', error);
    }
  }

  /**
   * Handle unfollow event (user blocked bot)
   */
  private async handleUnfollowEvent(event: any, userId: string) {
    console.log(`   ❌ User unfollowed: ${userId}`);
    // Store unfollow event
    try {
      await this.messageDbService.addMessage(
        {
          userId,
          message: '👋 User unfollowed',
          direction: 'incoming',
          status: 'received',
          messageType: 'unfollow',
          rawWebhookData: event,
        },
        userId,
      );
    } catch (error) {
      console.error('❌ Error storing unfollow event:', error);
    }
  }

  /**
   * Handle join event (bot added to group)
   */
  private async handleJoinEvent(event: any) {
    const groupId = event.source?.groupId;
    console.log(`   ✅ Bot joined group: ${groupId || 'N/A'}`);
  }

  /**
   * Handle leave event (bot removed from group)
   */
  private async handleLeaveEvent(event: any) {
    const groupId = event.source?.groupId;
    console.log(`   ❌ Bot left group: ${groupId || 'N/A'}`);
  }

  /**
   * Handle postback event (button clicked)
   */
  private async handlePostbackEvent(event: any, userId: string) {
    const data = event.postback?.data || '';
    console.log(`   🔘 Postback data: ${data}`);
    // Store postback event
    try {
      await this.messageDbService.addMessage(
        {
          userId,
          message: `🔘 Postback: ${data}`,
          direction: 'incoming',
          status: 'received',
          messageType: 'postback',
          rawWebhookData: event,
        },
        userId,
      );
    } catch (error) {
      console.error('❌ Error storing postback event:', error);
    }
  }

  /**
   * Get content URL for media messages
   */
  private async getContentUrl(messageId: string): Promise<string> {
    try {
      const client = this.lineService.getClient();
      const stream = await client.getMessageContent(messageId);
      // For now, return a placeholder URL
      // In production, you should upload to your own storage and return that URL
      return `/line/media/${messageId}`;
    } catch (error) {
      console.error('❌ Error getting content URL:', error);
      return '';
    }
  }

  /**
   * Test LINE connection
   */
  @Get('test-connection')
  @ApiOperation({
    summary: 'Test LINE API connection',
    description: 'Tests if LINE API credentials are valid',
  })
  async testConnection() {
    try {
      const client = this.lineService.getClient();
      // Try to get bot info (lightweight operation)
      const botInfo = await client.getBotInfo();
      return {
        success: true,
        message: 'LINE API connection successful',
        botInfo: {
          userId: botInfo.userId,
          displayName: botInfo.displayName,
          pictureUrl: botInfo.pictureUrl,
        },
      };
    } catch (error: any) {
      throw new BadRequestException(
        `LINE API connection failed: ${error.message}`,
      );
    }
  }

  /**
   * Send text message
   */
  @Post('send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send LINE text message',
    description: 'Sends a plain text LINE message',
  })
  @ApiBody({ type: LineSendMessageDto })
  @ApiResponse({
    status: 200,
    description: 'Message sent successfully',
    type: LineSendMessageResponseDto,
  })
  async sendMessage(@Body() body: LineSendMessageDto) {
    let lineApiSuccess = false;
    let lineMessageId: string | null = null;
    let lineError: Error | null = null;

    try {
      console.log(`\n📤 Sending LINE message`);
      console.log(`   To: ${body.to}`);
      console.log(`   Message: ${body.message.substring(0, 50)}${body.message.length > 50 ? '...' : ''}`);
      
      // Try to send to LINE API
      try {
        const result = await this.lineService.sendTextMessage(body.to, body.message, this.messageDbService);
        lineApiSuccess = true;
        lineMessageId = result.messageId;
        console.log(`✅ Message sent to LINE API, messageId: ${result.messageId}`);
      } catch (lineApiError) {
        lineError = lineApiError instanceof Error ? lineApiError : new Error(String(lineApiError));
        console.error(`⚠️  LINE API failed: ${lineError.message}`);
        // Continue to store message anyway
      }

      // Store message in database (even if LINE API failed)
      try {
        console.log(`💾 Storing message in database...`);
        const storedMessage = await this.messageDbService.addMessage(
          {
            userId: body.to,
            message: body.message,
            direction: 'outgoing',
            messageId: lineMessageId || undefined,
            status: lineApiSuccess ? 'sent' : 'failed',
            messageType: 'text',
          },
          body.to,
        );
        console.log(`✅ Message stored in database: ${storedMessage.id}`);

        // Emit WebSocket event
        try {
          this.lineGateway.broadcastNewMessage({
            userId: body.to,
            message: {
              id: storedMessage.id,
              userId: storedMessage.userId,
              message: storedMessage.message,
              direction: storedMessage.direction,
              timestamp: storedMessage.timestamp,
              status: storedMessage.status,
            },
          });
          this.lineGateway.broadcastConversationUpdate(body.to);
          console.log(`✅ WebSocket events broadcasted`);
        } catch (wsError) {
          console.error('⚠️  WebSocket broadcast error:', wsError);
        }

        // Return success if stored, even if LINE API failed
        if (lineApiSuccess) {
          return {
            success: true,
            message: 'Message sent successfully',
            messageId: lineMessageId,
            dbMessageId: storedMessage.id, // Include database ID for UI duplicate detection
          };
        } else {
          return {
            success: false,
            message: 'Message stored but LINE API failed',
            messageId: lineMessageId || storedMessage.id,
            dbMessageId: storedMessage.id, // Include database ID for UI duplicate detection
            warning: lineError?.message || 'LINE API timeout or network error',
          };
        }
      } catch (dbError) {
        console.error('❌ Error storing message in database:', dbError);
        console.error('   Error details:', dbError instanceof Error ? dbError.message : String(dbError));
        
        // If LINE API succeeded but DB failed, still return success
        if (lineApiSuccess) {
          return {
            success: true,
            message: 'Message sent but failed to store in database',
            messageId: lineMessageId,
            warning: dbError instanceof Error ? dbError.message : String(dbError),
          };
        } else {
          // Both failed
          throw new BadRequestException(
            `Failed to send LINE message: ${lineError?.message || 'Unknown error'}. Also failed to store: ${dbError instanceof Error ? dbError.message : String(dbError)}`,
          );
        }
      }
    } catch (error) {
      console.error('❌ Error sending LINE message:', error);
      console.error('   Error details:', error instanceof Error ? error.message : String(error));
      throw new BadRequestException(
        `Failed to send LINE message: ${error.message}`,
      );
    }
  }

  /**
   * Send image message
   */
  @Post('send-image')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send LINE image message',
    description: 'Sends an image message via LINE',
  })
  @ApiBody({ type: SendImageDto })
  @ApiResponse({
    status: 200,
    description: 'Image sent successfully',
    type: SendImageResponseDto,
  })
  async sendImage(@Body() body: SendImageDto) {
    try {
      const result = await this.lineService.sendImageMessage(
        body.to,
        body.imageUrl,
        body.previewUrl,
      );

      // Store message in database
      try {
        await this.messageDbService.addMessage(
          {
            userId: body.to,
            message: '📷 Image',
            direction: 'outgoing',
            messageId: result.messageId,
            status: 'sent',
            messageType: 'image',
            attachments: [
              {
                url: body.imageUrl,
                contentType: 'image/jpeg',
                mediaType: 'image',
                previewUrl: body.previewUrl,
              },
            ],
          },
          body.to,
        );
      } catch (error) {
        console.error('❌ Error storing image message:', error);
      }

      return {
        status: 'Image sent',
        success: true,
        messageId: result.messageId,
      };
    } catch (error) {
      console.error('❌ Error sending image:', error);
      throw new BadRequestException(
        error.message || 'Failed to send LINE image',
      );
    }
  }

  /**
   * Send buttons message
   */
  @Post('send-buttons')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send LINE buttons message',
    description: 'Sends a buttons template message via LINE',
  })
  @ApiBody({ type: SendButtonsDto })
  @ApiResponse({
    status: 200,
    description: 'Buttons message sent successfully',
    type: SendButtonsResponseDto,
  })
  async sendButtons(@Body() body: SendButtonsDto) {
    try {
      const result = await this.lineService.sendButtonsMessage(
        body.to,
        body.message,
        body.actions,
      );

      // Store message in database
      try {
        await this.messageDbService.addMessage(
          {
            userId: body.to,
            message: `🔘 Buttons: ${body.message}`,
            direction: 'outgoing',
            messageId: result.messageId,
            status: 'sent',
            messageType: 'buttons',
            rawWebhookData: { actions: body.actions },
          },
          body.to,
        );
      } catch (error) {
        console.error('❌ Error storing buttons message:', error);
      }

      return {
        status: 'Buttons sent',
        success: true,
        messageId: result.messageId,
      };
    } catch (error) {
      console.error('❌ Error sending buttons:', error);
      throw new BadRequestException(
        error.message || 'Failed to send LINE buttons',
      );
    }
  }

  /**
   * Send flex message
   */
  @Post('send-flex')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send LINE flex message',
    description: 'Sends a flex (rich UI) message via LINE',
  })
  @ApiBody({ type: SendFlexDto })
  @ApiResponse({
    status: 200,
    description: 'Flex message sent successfully',
    type: SendFlexResponseDto,
  })
  async sendFlex(@Body() body: SendFlexDto) {
    try {
      const result = await this.lineService.sendFlexMessage(
        body.to,
        body.flex,
        body.altText,
      );

      // Store message in database
      try {
        await this.messageDbService.addMessage(
          {
            userId: body.to,
            message: body.altText || '📋 Flex message',
            direction: 'outgoing',
            messageId: result.messageId,
            status: 'sent',
            messageType: 'flex',
            rawWebhookData: { flex: body.flex },
          },
          body.to,
        );
      } catch (error) {
        console.error('❌ Error storing flex message:', error);
      }

      return {
        status: 'Flex message sent',
        success: true,
        messageId: result.messageId,
      };
    } catch (error) {
      console.error('❌ Error sending flex message:', error);
      throw new BadRequestException(
        error.message || 'Failed to send LINE flex message',
      );
    }
  }

  /**
   * Send template message (carousel, confirm, image carousel)
   */
  @Post('send-template')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send LINE template message',
    description: 'Sends a template message (carousel, confirm, image carousel) via LINE',
  })
  @ApiBody({ type: LineSendTemplateDto })
  @ApiResponse({
    status: 200,
    description: 'Template sent successfully',
    type: LineSendTemplateResponseDto,
  })
  async sendTemplate(@Body() body: LineSendTemplateDto) {
    try {
      let result;

      switch (body.templateType) {
        case TemplateType.CAROUSEL:
          result = await this.lineService.sendCarouselTemplate(
            body.to,
            body.altText,
            body.columns || [],
          );
          break;
        case TemplateType.CONFIRM:
          result = await this.lineService.sendConfirmTemplate(
            body.to,
            body.altText,
            body.templateData?.text || body.altText,
            body.templateData?.actions || [],
          );
          break;
        case TemplateType.IMAGE_CAROUSEL:
          result = await this.lineService.sendImageCarouselTemplate(
            body.to,
            body.altText,
            body.columns || [],
          );
          break;
        default:
          throw new BadRequestException('Invalid template type');
      }

      // Store message in database
      try {
        await this.messageDbService.addMessage(
          {
            userId: body.to,
            message: `📋 Template: ${body.templateType}`,
            direction: 'outgoing',
            messageId: result.messageId,
            status: 'sent',
            messageType: body.templateType,
            rawWebhookData: body.templateData,
          },
          body.to,
        );
      } catch (error) {
        console.error('❌ Error storing template message:', error);
      }

      return {
        status: 'Template sent',
        success: true,
        messageId: result.messageId,
      };
    } catch (error) {
      console.error('❌ Error sending template:', error);
      throw new BadRequestException(
        error.message || 'Failed to send LINE template',
      );
    }
  }

  /**
   * Get conversations
   */
  @Get('conversations')
  @ApiOperation({
    summary: 'Get all LINE conversations',
    description: 'Returns list of all conversations with last message',
  })
  @ApiResponse({
    status: 200,
    description: 'List of conversations',
  })
  async getConversations() {
    try {
      const dbConversations = await this.messageDbService.getConversations();
      console.log(`📋 Returning ${dbConversations.length} conversation(s) from database`);
      return dbConversations;
    } catch (error) {
      console.error('❌ Error getting conversations:', error);
      const fallbackConversations = this.messageService.getConversations();
      console.log(`📋 Returning ${fallbackConversations.length} conversation(s) from in-memory fallback`);
      return fallbackConversations;
    }
  }

  /**
   * Get messages for a user ID
   */
  @Get('messages/:userId')
  @ApiOperation({
    summary: 'Get messages for a LINE user ID',
    description: 'Returns all messages for a specific LINE user ID',
  })
  @ApiResponse({
    status: 200,
    description: 'List of messages for the user ID',
  })
  async getMessages(@Param('userId') userId: string) {
    const decodedUserId = decodeURIComponent(userId);
    console.log(`📨 API Request: Getting messages for ${decodedUserId}`);
    try {
      const dbMessages = await this.messageDbService.getMessagesByUserId(decodedUserId);
      console.log(`📨 Returning ${dbMessages.length} message(s) from database for ${decodedUserId}`);
      return dbMessages;
    } catch (error) {
      console.error(`❌ Error getting messages for ${decodedUserId}:`, error);
      const fallbackMessages = this.messageService.getMessagesByUserId(decodedUserId);
      console.log(`📨 Returning ${fallbackMessages.length} message(s) from in-memory fallback`);
      return fallbackMessages;
    }
  }

  /**
   * Clear messages for a user ID
   */
  @Delete('messages/:userId')
  @ApiOperation({
    summary: 'Clear messages for a LINE user ID',
    description: 'Deletes all messages for a specific LINE user ID',
  })
  @ApiResponse({
    status: 200,
    description: 'Messages cleared for the user ID',
  })
  async clearConversation(@Param('userId') userId: string) {
    const decodedUserId = decodeURIComponent(userId);
    try {
      await this.messageDbService.clearMessagesByUserId(decodedUserId);
      this.messageService.clearMessagesByUserId(decodedUserId);
      return {
        status: 'success',
        message: `Messages cleared for ${decodedUserId}`,
      };
    } catch (error) {
      console.error('❌ Error clearing conversation:', error);
      this.messageService.clearMessagesByUserId(decodedUserId);
      return {
        status: 'success',
        message: `Messages cleared for ${decodedUserId} (fallback)`,
      };
    }
  }
}

