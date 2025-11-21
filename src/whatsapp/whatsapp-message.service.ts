import { Injectable } from '@nestjs/common';

export interface Attachment {
  url: string;
  contentType: string;
  mediaSid?: string;
  filename?: string;
  mediaType?: string;
}

export interface Message {
  id: string;
  phoneNumber: string;
  message: string;
  direction: 'incoming' | 'outgoing';
  timestamp: Date;
  messageSid?: string;
  status?: string;
  attachments?: Attachment[];
}

@Injectable()
export class WhatsappMessageService {
  private messages: Message[] = [];

  addMessage(message: Omit<Message, 'id' | 'timestamp'>): Message {
    const newMessage: Message = {
      id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date(),
      ...message,
    };
    this.messages.push(newMessage);
    return newMessage;
  }

  getMessagesByPhoneNumber(phoneNumber: string): Message[] {
    return this.messages
      .filter((msg) => msg.phoneNumber === phoneNumber)
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  }

  getAllMessages(): Message[] {
    return this.messages.sort(
      (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
    );
  }

  getConversations(): {
    phoneNumber: string;
    lastMessage: Message;
    unreadCount: number;
    messageCount: number;
  }[] {
    const phoneNumbers = new Set(this.messages.map((msg) => msg.phoneNumber));
    const conversations = Array.from(phoneNumbers).map((phoneNumber) => {
      const messages = this.getMessagesByPhoneNumber(phoneNumber);
      const lastMessage = messages[messages.length - 1];
      return {
        phoneNumber,
        lastMessage,
        unreadCount: 0, // Can be enhanced later
        messageCount: messages.length,
      };
    });

    return conversations.sort(
      (a, b) =>
        b.lastMessage.timestamp.getTime() - a.lastMessage.timestamp.getTime(),
    );
  }

  clearMessages(): void {
    this.messages = [];
  }

  clearMessagesByPhoneNumber(phoneNumber: string): void {
    this.messages = this.messages.filter(
      (msg) => msg.phoneNumber !== phoneNumber,
    );
  }
}

