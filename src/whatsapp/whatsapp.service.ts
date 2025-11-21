import { Injectable, BadRequestException } from '@nestjs/common';
import twilio from 'twilio';

@Injectable()
export class WhatsappService {
  private accountSid: string;
  private authToken: string;
  private from: string;
  private client: twilio.Twilio;

  constructor() {
    // Validate and set Account SID
    this.accountSid = process.env.TWILIO_ACCOUNT_SID || '';
    if (!this.accountSid) {
      throw new BadRequestException(
        'TWILIO_ACCOUNT_SID environment variable is required',
      );
    }
    if (!this.accountSid.startsWith('AC')) {
      throw new BadRequestException(
        'TWILIO_ACCOUNT_SID must start with "AC" (e.g., ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx)',
      );
    }
    if (this.accountSid.length !== 34) {
      throw new BadRequestException(
        'TWILIO_ACCOUNT_SID must be 34 characters long',
      );
    }

    // Validate and set Auth Token
    this.authToken = process.env.TWILIO_AUTH_TOKEN || '';
    if (!this.authToken) {
      throw new BadRequestException(
        'TWILIO_AUTH_TOKEN environment variable is required',
      );
    }
    if (this.authToken.length !== 32) {
      throw new BadRequestException(
        'TWILIO_AUTH_TOKEN must be 32 characters long',
      );
    }

    // Set WhatsApp From number
    this.from = process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886';

    // Initialize Twilio client
    try {
      this.client = twilio(this.accountSid, this.authToken);
    } catch (error) {
      throw new BadRequestException(
        `Failed to initialize Twilio client: ${error.message}`,
      );
    }
  }

  async sendMessage(to: string, message: string) {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', `whatsapp:${to}`);
      console.log('From:', this.from);
      console.log('Message:', message);
      console.log('Sending...');

      const result = await this.client.messages.create({
        from: this.from,
        to: `whatsapp:${to}`,
        body: message,
      });

      console.log('✅ Message sent successfully!');
      console.log('Message SID:', result.sid);
      console.log('Status:', result.status);
      console.log('='.repeat(60) + '\n');
      return { success: true, messageSid: result.sid };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING MESSAGE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send message: ${error.message}`);
    }
  }

  async sendTemplateMessage(
    to: string,
    contentSid: string,
    contentVariables?: string | Record<string, string>,
  ) {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING TEMPLATE MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', `whatsapp:${to}`);
      console.log('From:', this.from);
      console.log('Content SID:', contentSid);
      console.log('Content Variables:', contentVariables || 'None');
      console.log('Sending...');

      // Convert contentVariables to string if it's an object
      const variablesString =
        typeof contentVariables === 'string'
          ? contentVariables
          : JSON.stringify(contentVariables || {});

      const result = await this.client.messages.create({
        from: this.from,
        to: `whatsapp:${to}`,
        contentSid: contentSid,
        contentVariables: variablesString,
      });

      console.log('✅ Template message sent successfully!');
      console.log('Message SID:', result.sid);
      console.log('Status:', result.status);
      console.log('='.repeat(60) + '\n');
      return { success: true, messageSid: result.sid };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING TEMPLATE MESSAGE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send template message: ${error.message}`);
    }
  }

  async sendMediaMessage(
    to: string,
    mediaUrl: string,
    message?: string,
  ) {
    try {
      const timestamp = new Date().toLocaleString();
      console.log('\n' + '='.repeat(60));
      console.log(`📤 SENDING MEDIA MESSAGE - ${timestamp}`);
      console.log('='.repeat(60));
      console.log('To:', `whatsapp:${to}`);
      console.log('From:', this.from);
      console.log('Media URL:', mediaUrl);
      console.log('Message:', message || '(No text)');
      console.log('Sending...');

      const messageParams: any = {
        from: this.from,
        to: `whatsapp:${to}`,
        mediaUrl: [mediaUrl],
      };

      // Note: WhatsApp doesn't support body text with video, audio, document, or location
      // Only images can have body text
      if (message) {
        messageParams.body = message;
      }

      const result = await this.client.messages.create(messageParams);

      console.log('✅ Media message sent successfully!');
      console.log('Message SID:', result.sid);
      console.log('Status:', result.status);
      console.log('='.repeat(60) + '\n');
      return { success: true, messageSid: result.sid };
    } catch (error) {
      console.error('\n' + '='.repeat(60));
      console.error('❌ ERROR SENDING MEDIA MESSAGE');
      console.error('='.repeat(60));
      console.error('Error:', error.message);
      if (error.response) {
        console.error('Response:', JSON.stringify(error.response, null, 2));
      }
      console.error('='.repeat(60) + '\n');
      throw new Error(`Failed to send media message: ${error.message}`);
    }
  }
}

