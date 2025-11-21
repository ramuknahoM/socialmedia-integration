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
  namespace: '/line',
})
export class LineGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(LineGateway.name);
  private connectedClients = new Map<string, Socket>();

  handleConnection(client: Socket) {
    this.logger.log(`✅ Client connected: ${client.id}`);
    this.connectedClients.set(client.id, client);
    
    client.emit('connected', {
      message: 'Connected to LINE real-time updates',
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
    this.logger.log(`📤 Broadcasting new LINE message to ${this.connectedClients.size} client(s)`);
    this.server.emit('newMessage', message);
  }

  /**
   * Broadcast updated conversation list
   */
  broadcastConversationUpdate(userId: string) {
    this.logger.log(`📤 Broadcasting LINE conversation update for ${userId}`);
    this.server.emit('conversationUpdate', { userId });
  }

  /**
   * Broadcast new conversation
   */
  broadcastNewConversation(conversation: any) {
    this.logger.log(`📤 Broadcasting new LINE conversation`);
    this.server.emit('newConversation', conversation);
  }

  /**
   * Subscribe to conversation updates
   */
  @SubscribeMessage('subscribeConversation')
  handleSubscribeConversation(client: Socket, payload: { userId: string }) {
    this.logger.log(`📱 Client ${client.id} subscribed to conversation: ${payload.userId}`);
    client.join(`conversation:${payload.userId}`);
    client.emit('subscribed', { userId: payload.userId });
  }

  /**
   * Unsubscribe from conversation updates
   */
  @SubscribeMessage('unsubscribeConversation')
  handleUnsubscribeConversation(client: Socket, payload: { userId: string }) {
    this.logger.log(`📱 Client ${client.id} unsubscribed from conversation: ${payload.userId}`);
    client.leave(`conversation:${payload.userId}`);
  }

  /**
   * Send message update to specific conversation room
   */
  sendToConversation(userId: string, event: string, data: any) {
    this.server.to(`conversation:${userId}`).emit(event, data);
  }
}

