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
import { WhatsappService } from './whatsapp.service';
import { WhatsappMessageService } from './whatsapp-message.service';
import { WhatsappMessageDbService } from './whatsapp-message-db.service';
import { WhatsappChatbotService } from './whatsapp-chatbot.service';
import {
  SendMessageDto,
  SendMessageResponseDto,
} from './dto/send-message.dto';
import {
  SendTemplateDto,
  SendTemplateResponseDto,
} from './dto/send-template.dto';
import {
  SendMediaDto,
  SendMediaResponseDto,
} from './dto/send-media.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';
import { WhatsappGateway } from './whatsapp.gateway';

@ApiTags('whatsapp')
@Controller('whatsapp')
export class WhatsappController {
  constructor(
    private readonly whatsappService: WhatsappService,
    private readonly messageService: WhatsappMessageService,
    private readonly messageDbService: WhatsappMessageDbService,
    private readonly chatbotService: WhatsappChatbotService,
    private readonly whatsappGateway: WhatsappGateway,
  ) {}

  @Post('incoming')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'WhatsApp incoming webhook',
    description:
      'Webhook endpoint for receiving incoming WhatsApp messages from Twilio. This endpoint is called by Twilio, not directly by clients.',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns OK to acknowledge receipt to Twilio',
    type: String,
    example: 'OK',
  })
  @ApiBadRequestResponse({
    description: 'Bad request',
    type: ErrorResponseDto,
  })
  @ApiBody({
    description: 'Incoming message data from Twilio',
    schema: {
      type: 'object',
      properties: {
        From: { type: 'string', example: 'whatsapp:+14155238886' },
        To: { type: 'string', example: 'whatsapp:+917418288117' },
        Body: { type: 'string', example: 'Hello!' },
        MessageSid: {
          type: 'string',
          example: 'SMxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
        },
      },
    },
  })
  async handleIncoming(@Body() body: any) {
    try {
      const fromNumber = body.From?.replace('whatsapp:', '') || '';
      const messageText = body.Body || '';
      const timestamp = new Date().toLocaleString();

      // Extract attachments from Twilio webhook
      const attachments: Array<{
        url: string;
        contentType: string;
        mediaSid?: string;
        filename?: string;
        mediaType?: string;
      }> = [];

      const numMedia = parseInt(body.NumMedia || '0', 10);
      if (numMedia > 0) {
        for (let i = 0; i < numMedia; i++) {
          const mediaUrl = body[`MediaUrl${i}`];
          const contentType = body[`MediaContentType${i}`] || 'application/octet-stream';
          const mediaSid = body[`MediaSid${i}`];

          if (mediaUrl) {
            // Determine media type
            let mediaType = 'document';
            if (contentType.startsWith('image/')) {
              // Check if it's a sticker (WebP format is commonly used for stickers)
              if (contentType.includes('webp') || body.Body?.toLowerCase().includes('sticker')) {
                mediaType = 'sticker';
              } else {
                mediaType = 'image';
              }
            } else if (contentType.startsWith('video/')) {
              mediaType = 'video';
            } else if (contentType.startsWith('audio/')) {
              mediaType = 'audio';
            } else if (contentType.includes('pdf')) {
              mediaType = 'document';
            }

            // Extract filename from URL or content type
            let filename: string | undefined;
            try {
              const urlParts = mediaUrl.split('/');
              const lastPart = urlParts[urlParts.length - 1];
              if (lastPart && lastPart.includes('.')) {
                filename = lastPart.split('?')[0]; // Remove query params
              } else {
                // Generate filename from content type
                const ext = contentType.split('/')[1]?.split(';')[0] || 'bin';
                const extension = ext === 'webp' && mediaType === 'sticker' ? 'webp' : ext;
                filename = `${mediaType}_${i + 1}.${extension}`;
              }
            } catch (e) {
              filename = `${mediaType}_${i + 1}`;
            }

            // Use proxy URL for media access
            const proxyUrl = `/whatsapp/media/proxy?url=${encodeURIComponent(mediaUrl)}`;

            attachments.push({
              url: proxyUrl,
              contentType,
              mediaSid,
              filename,
              mediaType,
            });
          }
        }
      }

      // Extract client phone number from "To" field (this is the client's Twilio WhatsApp number)
      const clientPhoneNumber = body.To?.replace('whatsapp:', '') || '';
      
      console.log('\n' + '='.repeat(60));
      console.log('🔍 DATABASE OPERATION: Processing INBOUND message');
      console.log('='.repeat(60));
      console.log('From (user):', fromNumber);
      console.log('To (client/Twilio):', clientPhoneNumber);
      console.log('Profile Name:', body.ProfileName || 'N/A');
      console.log('Message Type:', body.MessageType || 'text');
      console.log('Routing: Using USER phone for database selection');
      console.log('Storage: Storing full Twilio webhook data');
      console.log('='.repeat(60) + '\n');

      // Store message in database with all Twilio webhook fields
      // For inbound: User (From) sends to Client (To) → Store in USER's DB (client_917418288117)
      try {
        console.log('\n' + '='.repeat(60));
        console.log('💾 STORING MESSAGE IN DATABASE');
        console.log('='.repeat(60));
        console.log(`Message text: ${messageText || '(empty)'}`);
        console.log(`Message text length: ${messageText?.length || 0}`);
        console.log(`Attachments count: ${attachments.length}`);
        if (attachments.length > 0) {
          attachments.forEach((att, idx) => {
            console.log(`  Attachment ${idx + 1}:`);
            console.log(`    URL: ${att.url}`);
            console.log(`    Filename: ${att.filename || 'N/A'}`);
            console.log(`    ContentType: ${att.contentType || 'N/A'}`);
            console.log(`    MediaType: ${att.mediaType || 'N/A'}`);
          });
        }
        console.log('='.repeat(60) + '\n');

        const storedMessage = await this.messageDbService.addMessage(
          {
            phoneNumber: fromNumber, // User's phone number (for UI/conversation)
            message: messageText || (attachments.length > 0 ? `📎 ${attachments.length} attachment(s)` : ''),
            direction: 'incoming',
            messageSid: body.MessageSid,
            status: body.SmsStatus || 'received',
            attachments: attachments.length > 0 ? attachments : undefined,
            // Twilio webhook fields
            fromNumber: fromNumber,
            toNumber: clientPhoneNumber,
            profileName: body.ProfileName,
            waId: body.WaId,
            accountSid: body.AccountSid,
            smsMessageSid: body.SmsMessageSid,
            smsSid: body.SmsSid,
            messageType: body.MessageType || 'text',
            numMedia: numMedia,
            numSegments: parseInt(body.NumSegments || '0', 10),
            rawWebhookData: body, // Store full webhook data
          },
          fromNumber, // USER's phone number (for database routing) - creates client_917418288117
        );
        console.log('✅ Message stored in database successfully');
        
        // Emit WebSocket event for real-time UI update
        try {
          // Ensure message has all required fields for UI
          const messageForUI = {
            id: storedMessage.id,
            phoneNumber: fromNumber,
            message: storedMessage.message,
            direction: storedMessage.direction,
            timestamp: storedMessage.timestamp,
            status: storedMessage.status,
            attachments: storedMessage.attachments,
            fromNumber: storedMessage.fromNumber || fromNumber,
            toNumber: storedMessage.toNumber || clientPhoneNumber,
          };
          
          this.whatsappGateway.broadcastNewMessage({
            phoneNumber: fromNumber,
            message: messageForUI,
          });
          this.whatsappGateway.broadcastConversationUpdate(fromNumber);
          console.log('✅ WebSocket event broadcasted for incoming message');
        } catch (wsError) {
          console.error('⚠️  WebSocket broadcast error (non-critical):', wsError);
        }
        console.log(`   User: ${fromNumber} (${body.ProfileName || 'No name'})`);
        console.log(`   Client: ${clientPhoneNumber}`);
        console.log(`   Database: client_${fromNumber.replace(/\D/g, '')}`);
        console.log(`   Message includes emojis: ${/[^\x00-\x7F]/.test(messageText || '')}`);
        console.log(`   Attachments stored: ${attachments.length}`);
      } catch (error) {
        console.error('❌ Error storing message in database:', error);
        // Fallback to in-memory service
        this.messageService.addMessage({
          phoneNumber: fromNumber,
          message: messageText || (attachments.length > 0 ? `📎 ${attachments.length} attachment(s)` : ''),
          direction: 'incoming',
          messageSid: body.MessageSid,
          status: 'received',
          attachments: attachments.length > 0 ? attachments : undefined,
        });
      }

      // Process chatbot flow (only for text messages without attachments)
      if (messageText && attachments.length === 0) {
        try {
          console.log('🤖 Processing chatbot flow...');
          console.log(`   Message: "${messageText}"`);
          console.log(`   From: ${fromNumber}`);
          const chatbotResult = await this.chatbotService.processMessage(
            fromNumber,
            messageText,
            clientPhoneNumber,
          );

          console.log(`   Chatbot result: shouldSendReply=${chatbotResult.shouldSendReply}, hasReply=${!!chatbotResult.replyMessage}`);
          
          if (chatbotResult.shouldSendReply && chatbotResult.replyMessage) {
            console.log('📤 Sending chatbot reply...');
            console.log(`   Reply message: "${chatbotResult.replyMessage.substring(0, 100)}${chatbotResult.replyMessage.length > 100 ? '...' : ''}"`);
            await this.whatsappService.sendMessage(
              fromNumber,
              chatbotResult.replyMessage,
            );
            console.log('✅ Chatbot reply sent successfully via Twilio');

            // Store the chatbot reply in database
            try {
              const chatbotReply = await this.messageDbService.addMessage(
                {
                  phoneNumber: fromNumber,
                  message: chatbotResult.replyMessage,
                  direction: 'outgoing',
                  status: 'sent',
                  fromNumber: clientPhoneNumber,
                  toNumber: fromNumber,
                  messageType: 'text',
                },
                fromNumber,
              );
              console.log('✅ Chatbot reply stored in database');
              
              // Emit WebSocket event for chatbot reply
              try {
                const chatbotReplyForUI = {
                  id: chatbotReply.id,
                  phoneNumber: fromNumber,
                  message: chatbotReply.message,
                  direction: chatbotReply.direction,
                  timestamp: chatbotReply.timestamp,
                  status: chatbotReply.status,
                  attachments: chatbotReply.attachments,
                  fromNumber: chatbotReply.fromNumber || clientPhoneNumber,
                  toNumber: chatbotReply.toNumber || fromNumber,
                };
                
                this.whatsappGateway.broadcastNewMessage({
                  phoneNumber: fromNumber,
                  message: chatbotReplyForUI,
                });
                this.whatsappGateway.broadcastConversationUpdate(fromNumber);
                console.log('✅ WebSocket event broadcasted for chatbot reply');
              } catch (wsError) {
                console.error('⚠️  WebSocket broadcast error (non-critical):', wsError);
              }
            } catch (error) {
              console.error('❌ Error storing chatbot reply:', error);
            }
          } else {
            console.log('ℹ️  No chatbot reply needed');
            console.log(`   Reason: shouldSendReply=${chatbotResult.shouldSendReply}, hasReply=${!!chatbotResult.replyMessage}`);
            if (!chatbotResult.shouldSendReply) {
              console.log('   → Manual mode or invalid state');
            }
            if (!chatbotResult.replyMessage) {
              console.log('   → No reply message generated');
            }
          }
        } catch (error: any) {
          console.error('❌ Error processing chatbot flow:', error);
          console.error('   Error details:', error?.message || error);
          console.error('   Stack:', error?.stack);
          console.error('   Full error:', JSON.stringify(error, null, 2));
          // Don't fail the webhook if chatbot fails
        }
      }

      // Console output
      console.log('\n' + '='.repeat(60));
      console.log(`📩 INCOMING MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('From:', body.From || 'N/A');
      console.log('To:', body.To || 'N/A');
      console.log('Message:', messageText || '(No text)');
      if (attachments.length > 0) {
        console.log(`📎 Attachments (${attachments.length}):`);
        attachments.forEach((att, idx) => {
          console.log(`  ${idx + 1}. ${att.filename || 'Unknown'} (${att.contentType})`);
          console.log(`     URL: ${att.url}`);
        });
      }
      console.log('Message SID:', body.MessageSid || 'N/A');
      console.log('Account SID:', body.AccountSid || 'N/A');
      console.log('Full Body:', JSON.stringify(body, null, 2));
      console.log('='.repeat(60) + '\n');

      // Twilio expects 200 OK response
      return 'OK';
    } catch (error) {
      console.error('❌ Error handling incoming message:', error);
      throw new BadRequestException('Failed to process incoming message');
    }
  }

  @Post('send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send WhatsApp message',
    description: 'Sends a plain text WhatsApp message via Twilio',
  })
  @ApiBody({ type: SendMessageDto })
  @ApiResponse({
    status: 200,
    description: 'Message sent successfully',
    type: SendMessageResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Bad request - validation failed or missing required fields',
    type: ErrorResponseDto,
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error - failed to send message',
    type: ErrorResponseDto,
  })
  async sendMessage(@Body() body: SendMessageDto) {
    try {
      const result = await this.whatsappService.sendMessage(body.to, body.message);
      
      // Store message in database
      // For outbound: Client sends to User (To) → Store in USER's DB (client_917418288117)
      // Get client phone number from Twilio config (TWILIO_WHATSAPP_FROM)
      const clientPhoneNumber = process.env.TWILIO_WHATSAPP_FROM?.replace('whatsapp:', '') || '';
      
      try {
        const storedMessage = await this.messageDbService.addMessage(
          {
            phoneNumber: body.to, // User's phone number (recipient)
            message: body.message,
            direction: 'outgoing',
            messageSid: result.messageSid,
            status: 'sent',
            // Twilio fields
            fromNumber: clientPhoneNumber,
            toNumber: body.to,
            messageType: 'text',
            rawWebhookData: result, // Store Twilio response
          },
          body.to, // USER's phone number (for database routing) - creates client_917418288117
        );
        console.log('✅ Outgoing message stored in database');
        console.log(`   From (client): ${clientPhoneNumber}`);
        console.log(`   To (user): ${body.to}`);
        console.log(`   Database: client_${body.to.replace(/\D/g, '')}`);
        
        // Emit WebSocket event for real-time UI update
        try {
          const outgoingMessageForUI = {
            id: storedMessage.id,
            phoneNumber: body.to,
            message: storedMessage.message,
            direction: storedMessage.direction,
            timestamp: storedMessage.timestamp,
            status: storedMessage.status,
            attachments: storedMessage.attachments,
            fromNumber: storedMessage.fromNumber || clientPhoneNumber,
            toNumber: storedMessage.toNumber || body.to,
          };
          
          this.whatsappGateway.broadcastNewMessage({
            phoneNumber: body.to,
            message: outgoingMessageForUI,
          });
          this.whatsappGateway.broadcastConversationUpdate(body.to);
          console.log('✅ WebSocket event broadcasted for outgoing message');
        } catch (wsError) {
          console.error('⚠️  WebSocket broadcast error (non-critical):', wsError);
        }
      } catch (error) {
        console.error('❌ Error storing outgoing message:', error);
        // Fallback to in-memory service
        this.messageService.addMessage({
          phoneNumber: body.to,
          message: body.message,
          direction: 'outgoing',
          messageSid: result.messageSid,
          status: 'sent',
        });
      }

      return { status: 'Message sent', ...result };
    } catch (error) {
      console.error('❌ Error sending message:', error);
      throw new BadRequestException(
        error.message || 'Failed to send WhatsApp message',
      );
    }
  }

  @Post('send-template')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send WhatsApp template message',
    description:
      'Sends a WhatsApp message using a Twilio content template with variables',
  })
  @ApiBody({ type: SendTemplateDto })
  @ApiResponse({
    status: 200,
    description: 'Template message sent successfully',
    type: SendTemplateResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Bad request - validation failed or missing required fields',
    type: ErrorResponseDto,
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error - failed to send template message',
    type: ErrorResponseDto,
  })
  async sendTemplateMessage(@Body() body: SendTemplateDto) {
    try {
      const result = await this.whatsappService.sendTemplateMessage(
        body.to,
        body.contentSid,
        body.contentVariables,
      );

      // Store template message in database
      const variablesText =
        typeof body.contentVariables === 'string'
          ? body.contentVariables
          : JSON.stringify(body.contentVariables || {});
      
      const clientPhoneNumber = process.env.TWILIO_WHATSAPP_FROM?.replace('whatsapp:', '') || '';
      
      try {
        await this.messageDbService.addMessage(
          {
            phoneNumber: body.to,
            message: `[Template: ${body.contentSid}] ${variablesText}`,
            direction: 'outgoing',
            messageSid: result.messageSid,
            status: 'sent',
            fromNumber: clientPhoneNumber,
            toNumber: body.to,
            messageType: 'template',
            templateName: body.contentSid,
            rawWebhookData: result,
          },
          body.to, // USER's phone number (for database routing)
        );
        console.log('✅ Template message stored in database');
        console.log(`   Database: client_${body.to.replace(/\D/g, '')}`);
      } catch (error) {
        console.error('❌ Error storing template message:', error);
        // Fallback to in-memory service
        this.messageService.addMessage({
          phoneNumber: body.to,
          message: `[Template: ${body.contentSid}] ${variablesText}`,
          direction: 'outgoing',
          messageSid: result.messageSid,
          status: 'sent',
        });
      }

      return { status: 'Template message sent', ...result };
    } catch (error) {
      console.error('❌ Error sending template message:', error);
      throw new BadRequestException(
        error.message || 'Failed to send WhatsApp template message',
      );
    }
  }

  @Post('send-media')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send WhatsApp media message',
    description:
      'Sends a WhatsApp message with media (image, video, audio, or document) via Twilio',
  })
  @ApiBody({ type: SendMediaDto })
  @ApiResponse({
    status: 200,
    description: 'Media message sent successfully',
    type: SendMediaResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Bad request - validation failed or missing required fields',
    type: ErrorResponseDto,
  })
  @ApiResponse({
    status: 500,
    description: 'Internal server error - failed to send media message',
    type: ErrorResponseDto,
  })
  async sendMediaMessage(@Body() body: SendMediaDto) {
    try {
      const result = await this.whatsappService.sendMediaMessage(
        body.to,
        body.mediaUrl,
        body.message,
      );

      // Determine media type from URL
      const mediaType = this.getMediaTypeFromUrl(body.mediaUrl);
      const mediaMessage = body.message || `📎 ${mediaType}`;

      // Get filename from body or extract from URL
      const filename = body.filename || this.getFilenameFromUrl(body.mediaUrl);

      // Store media message in database
      const clientPhoneNumber = process.env.TWILIO_WHATSAPP_FROM?.replace('whatsapp:', '') || '';
      
      try {
        // Extract file size and other metadata from body if available
        const attachmentMetadata: any = {
          url: body.mediaUrl,
          contentType: this.getContentTypeFromUrl(body.mediaUrl),
          filename: filename,
          mediaType: mediaType,
        };

        // Add optional metadata if provided
        if (body.fileSize) attachmentMetadata.fileSize = body.fileSize;
        if (body.width) attachmentMetadata.width = body.width;
        if (body.height) attachmentMetadata.height = body.height;
        if (body.duration) attachmentMetadata.duration = body.duration;
        if (body.mediaSid) attachmentMetadata.mediaSid = body.mediaSid;
        if (body.metadata) attachmentMetadata.metadata = body.metadata;

        await this.messageDbService.addMessage(
          {
            phoneNumber: body.to,
            message: mediaMessage,
            direction: 'outgoing',
            messageSid: result.messageSid,
            status: 'sent',
            attachments: [attachmentMetadata],
            fromNumber: clientPhoneNumber,
            toNumber: body.to,
            messageType: mediaType,
            numMedia: 1,
            rawWebhookData: result,
          },
          body.to, // USER's phone number (for database routing)
        );
        console.log('✅ Media message stored in database');
        console.log(`   Database: client_${body.to.replace(/\D/g, '')}`);
      } catch (error) {
        console.error('❌ Error storing media message:', error);
        // Fallback to in-memory service
        this.messageService.addMessage({
          phoneNumber: body.to,
          message: mediaMessage,
          direction: 'outgoing',
          messageSid: result.messageSid,
          status: 'sent',
          attachments: [
            {
              url: body.mediaUrl,
              contentType: this.getContentTypeFromUrl(body.mediaUrl),
              filename: filename,
              mediaType: mediaType,
            },
          ],
        });
      }

      return { status: 'Media message sent', ...result };
    } catch (error) {
      console.error('❌ Error sending media message:', error);
      throw new BadRequestException(
        error.message || 'Failed to send WhatsApp media message',
      );
    }
  }

  private getMediaTypeFromUrl(url: string): string {
    const lowerUrl = url.toLowerCase();
    if (lowerUrl.match(/\.(jpg|jpeg|png|gif|webp)$/)) return 'image';
    if (lowerUrl.match(/\.(mp4|mov|avi|mkv)$/)) return 'video';
    if (lowerUrl.match(/\.(mp3|wav|ogg|m4a)$/)) return 'audio';
    if (lowerUrl.match(/\.(pdf|doc|docx|xls|xlsx|ppt|pptx)$/)) return 'document';
    return 'document';
  }

  private getContentTypeFromUrl(url: string): string {
    const lowerUrl = url.toLowerCase();
    if (lowerUrl.endsWith('.jpg') || lowerUrl.endsWith('.jpeg')) return 'image/jpeg';
    if (lowerUrl.endsWith('.png')) return 'image/png';
    if (lowerUrl.endsWith('.gif')) return 'image/gif';
    if (lowerUrl.endsWith('.webp')) return 'image/webp';
    if (lowerUrl.endsWith('.mp4')) return 'video/mp4';
    if (lowerUrl.endsWith('.mp3')) return 'audio/mpeg';
    if (lowerUrl.endsWith('.pdf')) return 'application/pdf';
    return 'application/octet-stream';
  }

  private getFilenameFromUrl(url: string): string {
    try {
      const urlParts = url.split('/');
      return urlParts[urlParts.length - 1].split('?')[0];
    } catch {
      return 'attachment';
    }
  }

  @Get('conversations')
  @ApiOperation({
    summary: 'Get all conversations',
    description: 'Returns list of all conversations with last message',
  })
  @ApiResponse({
    status: 200,
    description: 'List of conversations',
  })
  async getConversations() {
    try {
      // Always use database service (it's the source of truth)
      const dbConversations = await this.messageDbService.getConversations();
      console.log(`📋 Returning ${dbConversations.length} conversation(s) from database`);
      return dbConversations;
    } catch (error) {
      console.error('❌ Error getting conversations from database:', error);
      // Fallback to in-memory service only on error
      const fallbackConversations = this.messageService.getConversations();
      console.log(`📋 Returning ${fallbackConversations.length} conversation(s) from in-memory fallback`);
      return fallbackConversations;
    }
  }

  @Get('messages/:phoneNumber')
  @ApiOperation({
    summary: 'Get messages for a phone number',
    description: 'Returns all messages for a specific phone number',
  })
  @ApiResponse({
    status: 200,
    description: 'List of messages for the phone number',
  })
  async getMessages(@Param('phoneNumber') phoneNumber: string) {
    // Decode phone number (handles + and other special characters)
    const decodedPhoneNumber = decodeURIComponent(phoneNumber);
    console.log(`📨 API Request: Getting messages for ${decodedPhoneNumber}`);
    try {
      // Always use database service (it's the source of truth)
      const dbMessages = await this.messageDbService.getMessagesByPhoneNumber(decodedPhoneNumber);
      console.log(`📨 Returning ${dbMessages.length} message(s) from database for ${decodedPhoneNumber}`);
      return dbMessages;
    } catch (error) {
      console.error(`❌ Error getting messages from database for ${decodedPhoneNumber}:`, error);
      // Fallback to in-memory service only on error
      const fallbackMessages = this.messageService.getMessagesByPhoneNumber(decodedPhoneNumber);
      console.log(`📨 Returning ${fallbackMessages.length} message(s) from in-memory fallback for ${decodedPhoneNumber}`);
      return fallbackMessages;
    }
  }

  @Get('messages')
  @ApiOperation({
    summary: 'Get all messages',
    description: 'Returns all messages across all conversations',
  })
  @ApiResponse({
    status: 200,
    description: 'List of all messages',
  })
  async getAllMessages() {
    try {
      // Try database service first
      const dbMessages = await this.messageDbService.getAllMessages();
      if (dbMessages.length > 0) {
        return dbMessages;
      }
      // Fallback to in-memory service
      return this.messageService.getAllMessages();
    } catch (error) {
      console.error('❌ Error getting all messages from database:', error);
      return this.messageService.getAllMessages();
    }
  }

  @Delete('messages')
  @ApiOperation({
    summary: 'Clear all messages',
    description: 'Deletes all stored messages and conversations',
  })
  @ApiResponse({
    status: 200,
    description: 'All messages cleared successfully',
  })
  async clearAllMessages() {
    try {
      await this.messageDbService.clearMessages();
      this.messageService.clearMessages();
      return { status: 'success', message: 'All messages cleared' };
    } catch (error) {
      console.error('❌ Error clearing messages:', error);
      this.messageService.clearMessages();
      return { status: 'success', message: 'All messages cleared (fallback)' };
    }
  }

  @Delete('messages/:phoneNumber')
  @ApiOperation({
    summary: 'Clear messages for a phone number',
    description: 'Deletes all messages for a specific phone number/conversation',
  })
  @ApiResponse({
    status: 200,
    description: 'Messages cleared for the phone number',
  })
  async clearConversation(@Param('phoneNumber') phoneNumber: string) {
    const decodedPhoneNumber = decodeURIComponent(phoneNumber);
    try {
      await this.messageDbService.clearMessagesByPhoneNumber(decodedPhoneNumber);
      this.messageService.clearMessagesByPhoneNumber(decodedPhoneNumber);
      return {
        status: 'success',
        message: `Messages cleared for ${decodedPhoneNumber}`,
      };
    } catch (error) {
      console.error('❌ Error clearing conversation:', error);
      this.messageService.clearMessagesByPhoneNumber(decodedPhoneNumber);
      return {
        status: 'success',
        message: `Messages cleared for ${decodedPhoneNumber} (fallback)`,
      };
    }
  }

  @Delete('conversations/:phoneNumber')
  @ApiOperation({
    summary: 'Delete conversation and number',
    description: 'Soft deletes all conversation data and marks the number as deleted in master table. If the same number is used again, old conversation will not appear.',
  })
  @ApiResponse({
    status: 200,
    description: 'Conversation and number deleted successfully',
  })
  async deleteConversation(@Param('phoneNumber') phoneNumber: string) {
    const decodedPhoneNumber = decodeURIComponent(phoneNumber);
    try {
      // Normalize phone number
      const normalizedPhone = decodedPhoneNumber.replace(/^whatsapp:/i, '').replace(/^\+/, '').replace(/\D/g, '');
      
      // Soft delete all messages and conversations in user database
      await this.messageDbService.clearMessagesByPhoneNumber(decodedPhoneNumber);
      
      // Update master table status to 'deleted'
      const masterDbService = (this.messageDbService as any).masterDbService;
      const masterPool = masterDbService.getPool();
      const masterDbName = masterDbService.getMasterDbName();
      await masterPool.query(
        `UPDATE \`${masterDbName}\`.master_clients 
         SET status = 'deleted', updated_at = CURRENT_TIMESTAMP
         WHERE (phone_number = ? OR phone_number = ? OR phone_number = ?) AND platform_type = 'whatsapp'`,
        [normalizedPhone, decodedPhoneNumber, decodedPhoneNumber.replace(/^\+/, '')],
      );
      
      // Also soft delete client record in user database
      const tenantDbService = (this.messageDbService as any).tenantDbService;
      const clientDbName = tenantDbService.getClientDbName(normalizedPhone, 'whatsapp');
      
      try {
        const pool = await tenantDbService.getClientPool(clientDbName);
        await pool.query(
          `UPDATE clients SET status = 'deleted', updated_at = CURRENT_TIMESTAMP
           WHERE phone_number = ? OR phone_number = ? OR phone_number = ?`,
          [normalizedPhone, decodedPhoneNumber, decodedPhoneNumber.replace(/^\+/, '')],
        );
        
        // Reset conversation state
        await pool.query(
          `UPDATE conversations 
           SET status = 'deleted',
               conversation_state = 'initial_menu',
               selected_mode = NULL,
               selected_time_slot = NULL,
               user_query = NULL,
               current_product_id = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE status != 'deleted'`,
        );
      } catch (error) {
        console.error('❌ Error updating client database:', error);
        // Continue even if this fails
      }
      
      return {
        status: 'success',
        message: `Conversation and number deleted for ${decodedPhoneNumber}. Old conversation will not appear if the same number is used again.`,
      };
    } catch (error) {
      console.error('❌ Error deleting conversation:', error);
      throw new BadRequestException(`Failed to delete conversation: ${error.message}`);
    }
  }

  @Get('media/proxy')
  @ApiOperation({
    summary: 'Proxy media from Twilio',
    description:
      'Proxies media files from Twilio with authentication. Used to display images, videos, and documents.',
  })
  async proxyMedia(
    @Query('url') mediaUrl: string,
    @Res() res: Response,
  ) {
    if (!mediaUrl) {
      throw new BadRequestException('Media URL is required');
    }

    try {
      // Fetch media from Twilio with authentication
      const accountSid = process.env.TWILIO_ACCOUNT_SID;
      const authToken = process.env.TWILIO_AUTH_TOKEN;

      if (!accountSid || !authToken) {
        throw new BadRequestException('Twilio credentials not configured');
      }

      // Create Basic Auth header
      const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

      // Fetch the media using axios
      const response = await axios.get(mediaUrl, {
        headers: {
          Authorization: `Basic ${auth}`,
        },
        responseType: 'arraybuffer',
      });

      // Get content type
      const contentType =
        response.headers['content-type'] || 'application/octet-stream';

      // Set response headers
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year

      // Send the media to the client
      res.send(Buffer.from(response.data));
    } catch (error) {
      console.error('Error proxying media:', error);
      throw new BadRequestException(
        `Failed to proxy media: ${error.message}`,
      );
    }
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (req, file, cb) => {
          const uploadDir = join(process.cwd(), 'uploads');
          if (!existsSync(uploadDir)) {
            mkdirSync(uploadDir, { recursive: true });
          }
          cb(null, uploadDir);
        },
        filename: (req, file, cb) => {
          // Preserve original filename but add unique prefix to avoid conflicts
          const uniqueSuffix =
            Date.now() + '-' + Math.round(Math.random() * 1e9);
          const originalName = file.originalname;
          const ext = extname(originalName);
          const nameWithoutExt = originalName.replace(ext, '');
          // Sanitize filename (remove special characters that might cause issues)
          const sanitizedName = nameWithoutExt.replace(/[^a-zA-Z0-9._-]/g, '_');
          // Keep original extension and add unique prefix
          cb(null, `${uniqueSuffix}_${sanitizedName}${ext}`);
        },
      }),
      limits: {
        fileSize: 50 * 1024 * 1024, // 50MB max file size
      },
      fileFilter: (req, file, cb) => {
        // Allow all file types
        cb(null, true);
      },
    }),
  )
  @ApiOperation({
    summary: 'Upload file for sending',
    description:
      'Uploads a file and returns a public URL that can be used to send media messages via WhatsApp.',
  })
  @ApiResponse({
    status: 200,
    description: 'File uploaded successfully',
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string', example: 'http://localhost:3000/whatsapp/files/1234567890-123456789.jpg' },
        filename: { type: 'string', example: 'image.jpg' },
        size: { type: 'number', example: 102400 },
        mimetype: { type: 'string', example: 'image/jpeg' },
      },
    },
  })
  async uploadFile(
    @UploadedFile() file: any,
    @Req() req: Request,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    try {
      // Priority order for base URL:
      // 1. Environment variable (PUBLIC_URL or NGROK_URL) - most reliable
      // 2. X-Forwarded-Host header (from ngrok/proxy)
      // 3. Request host header
      // 4. Fallback to localhost
      
      let baseUrl: string;
      const publicUrlEnv = process.env.PUBLIC_URL || process.env.NGROK_URL;
      
      // Debug logging
      console.log('\n' + '='.repeat(60));
      console.log('🔍 URL DETECTION DEBUG');
      console.log('='.repeat(60));
      console.log('PUBLIC_URL env:', process.env.PUBLIC_URL || '(not set)');
      console.log('NGROK_URL env:', process.env.NGROK_URL || '(not set)');
      console.log('Selected env var:', publicUrlEnv || '(not set)');
      console.log('Request host:', req.get('host'));
      console.log('X-Forwarded-Host:', req.get('x-forwarded-host') || '(not set)');
      console.log('X-Forwarded-Proto:', req.get('x-forwarded-proto') || '(not set)');
      
      if (publicUrlEnv) {
        // Use environment variable if set (remove trailing slash if present)
        baseUrl = publicUrlEnv.replace(/\/$/, '');
        console.log('✅ Using PUBLIC_URL from environment:', baseUrl);
      } else {
        // Try to detect from request headers (ngrok/proxy)
        const forwardedProto = req.get('x-forwarded-proto');
        const forwardedHost = req.get('x-forwarded-host');
        const protocol = forwardedProto || req.protocol || 'http';
        const host = forwardedHost || req.get('host') || 'localhost:3000';
        baseUrl = `${protocol}://${host}`;
        console.log('⚠️  Using detected URL from headers:', baseUrl);
      }
      console.log('='.repeat(60) + '\n');

      // Construct public URL
      const publicUrl = `${baseUrl}/whatsapp/files/${file.filename}`;
      
      // Warn if still using localhost (won't work with Twilio)
      if (publicUrl.includes('localhost') || publicUrl.includes('127.0.0.1')) {
        console.warn('⚠️  WARNING: File URL is localhost. Twilio cannot access this!');
        console.warn('   Set PUBLIC_URL or NGROK_URL environment variable, or access via ngrok.');
      }

      console.log('\n' + '='.repeat(60));
      console.log(`📤 FILE UPLOADED - ${new Date().toLocaleString()}`);
      console.log('='.repeat(60));
      console.log('Filename:', file.originalname);
      console.log('Stored as:', file.filename);
      console.log('Size:', file.size, 'bytes');
      console.log('MIME Type:', file.mimetype);
      console.log('Public URL:', publicUrl);
      console.log('='.repeat(60) + '\n');

      return {
        url: publicUrl,
        filename: file.originalname, // Return original filename
        size: file.size,
        mimetype: file.mimetype,
      };
    } catch (error) {
      console.error('Error uploading file:', error);
      throw new BadRequestException(`Failed to upload file: ${error.message}`);
    }
  }

  @Get('files/:filename')
  @ApiOperation({
    summary: 'Get uploaded file',
    description: 'Serves uploaded files publicly for use with Twilio media messages.',
  })
  async getFile(@Param('filename') filename: string, @Res() res: Response) {
    try {
      const filePath = join(process.cwd(), 'uploads', filename);

      if (!existsSync(filePath)) {
        throw new BadRequestException('File not found');
      }

      // Determine content type from extension
      const ext = extname(filename).toLowerCase();
      const mimeTypes: Record<string, string> = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.mp4': 'video/mp4',
        '.mp3': 'audio/mpeg',
        '.pdf': 'application/pdf',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xls': 'application/vnd.ms-excel',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };

      const contentType = mimeTypes[ext] || 'application/octet-stream';

      // Set CORS headers to allow images to load from any origin
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400'); // Cache for 1 day
      res.sendFile(filePath);
    } catch (error) {
      console.error('Error serving file:', error);
      throw new BadRequestException(`Failed to serve file: ${error.message}`);
    }
  }

  @Post('products')
  @ApiOperation({
    summary: 'Create a new product',
    description: 'Creates a new product for the chatbot automation flow',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', example: 'Product A' },
        description: { type: 'string', example: 'This is a description of Product A' },
        displayOrder: { type: 'number', example: 1 },
      },
      required: ['name'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Product created successfully',
  })
  async createProduct(@Body() body: { name: string; description?: string; displayOrder?: number }) {
    try {
      // Use a shared database for products (shared across all users)
      // Products are stored in client_shared database
      const tenantDbService = (this.messageDbService as any).tenantDbService;
      await tenantDbService.ensureSharedDatabase();
      const pool = await tenantDbService.getClientPool('client_shared');

      const productId = this.generateUUID();
      await pool.query(
        `INSERT INTO products (id, name, description, display_order, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [
          productId,
          body.name,
          body.description || '',
          body.displayOrder || 0,
        ],
      );

      // Broadcast WebSocket event for product update
      try {
        this.whatsappGateway.broadcastNewConversation({
          type: 'product_created',
          productId,
        });
      } catch (wsError) {
        console.error('⚠️  WebSocket broadcast error (non-critical):', wsError);
      }

      return {
        status: 'success',
        message: 'Product created successfully',
        productId,
      };
    } catch (error) {
      console.error('❌ Error creating product:', error);
      throw new BadRequestException(`Failed to create product: ${error.message}`);
    }
  }

  @Get('products')
  @ApiOperation({
    summary: 'Get all products',
    description: 'Returns all active products',
  })
  @ApiResponse({
    status: 200,
    description: 'List of products',
  })
  async getProducts() {
    try {
      const tenantDbService = (this.messageDbService as any).tenantDbService;
      await tenantDbService.ensureSharedDatabase();
      const pool = await tenantDbService.getClientPool('client_shared');

      const [rows] = await pool.query(
        `SELECT id, name, description, display_order, is_active, created_at
         FROM products 
         WHERE is_active = 1
         ORDER BY display_order ASC, name ASC`,
      );

      return {
        status: 'success',
        products: rows,
      };
    } catch (error) {
      console.error('❌ Error getting products:', error);
      // Return empty array if database doesn't exist
      return {
        status: 'success',
        products: [],
      };
    }
  }

  @Get('products/:id')
  @ApiOperation({
    summary: 'Get product by ID',
    description: 'Returns a specific product by ID',
  })
  @ApiResponse({
    status: 200,
    description: 'Product details',
  })
  async getProduct(@Param('id') id: string) {
    try {
      const tenantDbService = (this.messageDbService as any).tenantDbService;
      await tenantDbService.ensureSharedDatabase();
      const pool = await tenantDbService.getClientPool('client_shared');

      const [rows] = await pool.query(
        `SELECT id, name, description, display_order, is_active, created_at
         FROM products 
         WHERE id = ? AND is_active = 1`,
        [id],
      );

      const products = rows as any[];
      if (products.length === 0) {
        throw new BadRequestException('Product not found');
      }

      return {
        status: 'success',
        product: products[0],
      };
    } catch (error) {
      console.error('❌ Error getting product:', error);
      throw new BadRequestException(`Failed to get product: ${error.message}`);
    }
  }

  @Get('inquiries')
  @ApiOperation({
    summary: 'Get customer product inquiries',
    description: 'Returns all customer inquiries about products with phone numbers and queries',
  })
  @ApiResponse({
    status: 200,
    description: 'List of customer inquiries',
  })
  async getInquiries() {
    try {
      const inquiries = await this.messageDbService.getCustomerInquiries();
      return {
        status: 'success',
        inquiries,
      };
    } catch (error) {
      console.error('❌ Error getting inquiries:', error);
      throw new BadRequestException(`Failed to get inquiries: ${error.message}`);
    }
  }

  @Post('products/:id')
  @ApiOperation({
    summary: 'Update a product',
    description: 'Updates an existing product',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        displayOrder: { type: 'number' },
        isActive: { type: 'boolean' },
      },
    },
  })
  async updateProduct(
    @Param('id') id: string,
    @Body() body: { name?: string; description?: string; displayOrder?: number; isActive?: boolean },
  ) {
    try {
      const tenantDbService = (this.messageDbService as any).tenantDbService;
      await tenantDbService.ensureSharedDatabase();
      const pool = await tenantDbService.getClientPool('client_shared');

      const updateFields: string[] = [];
      const updateValues: any[] = [];

      if (body.name !== undefined) {
        updateFields.push('name = ?');
        updateValues.push(body.name);
      }
      if (body.description !== undefined) {
        updateFields.push('description = ?');
        updateValues.push(body.description);
      }
      if (body.displayOrder !== undefined) {
        updateFields.push('display_order = ?');
        updateValues.push(body.displayOrder);
      }
      if (body.isActive !== undefined) {
        updateFields.push('is_active = ?');
        updateValues.push(body.isActive ? 1 : 0);
      }

      if (updateFields.length === 0) {
        throw new BadRequestException('No fields to update');
      }

      updateValues.push(id);
      await pool.query(
        `UPDATE products 
         SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        updateValues,
      );

      return {
        status: 'success',
        message: 'Product updated successfully',
      };
    } catch (error) {
      console.error('❌ Error updating product:', error);
      throw new BadRequestException(`Failed to update product: ${error.message}`);
    }
  }

  @Delete('products/:id')
  @ApiOperation({
    summary: 'Delete a product',
    description: 'Soft deletes a product (sets is_active to 0)',
  })
  async deleteProduct(@Param('id') id: string) {
    try {
      const tenantDbService = (this.messageDbService as any).tenantDbService;
      await tenantDbService.ensureSharedDatabase();
      const pool = await tenantDbService.getClientPool('client_shared');

      await pool.query(
        `UPDATE products 
         SET is_active = 0, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [id],
      );

      return {
        status: 'success',
        message: 'Product deleted successfully',
      };
    } catch (error) {
      console.error('❌ Error deleting product:', error);
      throw new BadRequestException(`Failed to delete product: ${error.message}`);
    }
  }

  private generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}

