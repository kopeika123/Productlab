import { Module } from '@nestjs/common';
import { MessagesGateway } from './messages.gateway';
import { MessagesStreamService } from './messages-stream.service';

@Module({
  providers: [MessagesStreamService, MessagesGateway],
  exports: [MessagesStreamService],
})
export class MessagesModule {}
