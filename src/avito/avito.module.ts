import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { AvitoWatcherService } from './avito-watcher.service';

@Module({
  imports: [MessagesModule],
  providers: [AvitoWatcherService],
})
export class AvitoModule {}
