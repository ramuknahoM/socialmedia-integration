import { Module } from '@nestjs/common';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';
import { WhatsappMessageService } from './whatsapp-message.service';
import { WhatsappMessageDbService } from './whatsapp-message-db.service';
import { WhatsappChatbotService } from './whatsapp-chatbot.service';
import { WhatsappGateway } from './whatsapp.gateway';

@Module({
  controllers: [WhatsappController],
  providers: [
    WhatsappService,
    WhatsappMessageService,
    WhatsappMessageDbService,
    WhatsappChatbotService,
    WhatsappGateway,
  ],
  exports: [
    WhatsappService,
    WhatsappMessageService,
    WhatsappMessageDbService,
    WhatsappChatbotService,
    WhatsappGateway,
  ],
})
export class WhatsappModule {}

