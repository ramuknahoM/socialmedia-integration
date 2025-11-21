import { Injectable } from '@nestjs/common';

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
export class LineMessageService {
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

  getMessagesByUserId(userId: string): Message[] {
    return this.messages
      .filter((msg) => msg.userId === userId)
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  }

  getAllMessages(): Message[] {
    return this.messages.sort(
      (a, b) => b.timestamp.getTime() - a.timestamp.getTime(),
    );
  }

  getConversations(): {
    userId: string;
    lastMessage: Message;
    unreadCount: number;
    messageCount: number;
  }[] {
    const userIds = new Set(this.messages.map((msg) => msg.userId));
    const conversations = Array.from(userIds).map((userId) => {
      const messages = this.getMessagesByUserId(userId);
      const lastMessage = messages[messages.length - 1];
      return {
        userId,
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

  clearMessagesByUserId(userId: string): void {
    this.messages = this.messages.filter((msg) => msg.userId !== userId);
  }
}

