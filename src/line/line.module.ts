import { Module } from '@nestjs/common';
import { LineController } from './line.controller';
import { LineService } from './line.service';
import { LineMessageService } from './line-message.service';
import { LineMessageDbService } from './line-message-db.service';
import { LineGateway } from './line.gateway';

@Module({
  controllers: [LineController],
  providers: [
    LineService,
    LineMessageService,
    LineMessageDbService,
    LineGateway,
  ],
  exports: [
    LineService,
    LineMessageService,
    LineMessageDbService,
    LineGateway,
  ],
})
export class LineModule {}

