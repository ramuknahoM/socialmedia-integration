import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
  namespace: '/whatsapp',
})
export class WhatsappGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(WhatsappGateway.name);
  private connectedClients = new Map<string, Socket>();

  handleConnection(client: Socket) {
    this.logger.log(`✅ Client connected: ${client.id}`);
    this.connectedClients.set(client.id, client);
    
    // Send welcome message
    client.emit('connected', {
      message: 'Connected to WhatsApp real-time updates',
      clientId: client.id,
    });
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`❌ Client disconnected: ${client.id}`);
    this.connectedClients.delete(client.id);
  }

  /**
   * Broadcast new message to all connected clients
   */
  broadcastNewMessage(message: any) {
    this.logger.log(`📤 Broadcasting new message to ${this.connectedClients.size} client(s)`);
    this.server.emit('newMessage', message);
  }

  /**
   * Broadcast updated conversation list
   */
  broadcastConversationUpdate(phoneNumber: string) {
    this.logger.log(`📤 Broadcasting conversation update for ${phoneNumber}`);
    this.server.emit('conversationUpdate', { phoneNumber });
  }

  /**
   * Broadcast new conversation
   */
  broadcastNewConversation(conversation: any) {
    this.logger.log(`📤 Broadcasting new conversation`);
    this.server.emit('newConversation', conversation);
  }

  /**
   * Subscribe to conversation updates
   */
  @SubscribeMessage('subscribeConversation')
  handleSubscribeConversation(client: Socket, payload: { phoneNumber: string }) {
    this.logger.log(`📱 Client ${client.id} subscribed to conversation: ${payload.phoneNumber}`);
    client.join(`conversation:${payload.phoneNumber}`);
    client.emit('subscribed', { phoneNumber: payload.phoneNumber });
  }

  /**
   * Unsubscribe from conversation updates
   */
  @SubscribeMessage('unsubscribeConversation')
  handleUnsubscribeConversation(client: Socket, payload: { phoneNumber: string }) {
    this.logger.log(`📱 Client ${client.id} unsubscribed from conversation: ${payload.phoneNumber}`);
    client.leave(`conversation:${payload.phoneNumber}`);
  }

  /**
   * Send message update to specific conversation room
   */
  sendToConversation(phoneNumber: string, event: string, data: any) {
    this.server.to(`conversation:${phoneNumber}`).emit(event, data);
  }
}

