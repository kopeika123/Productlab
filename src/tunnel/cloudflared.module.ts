import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { CloudflaredService } from './cloudflared.service';

@Module({
  imports: [MessagesModule],
  providers: [CloudflaredService],
})
export class CloudflaredModule {}
