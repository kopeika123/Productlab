import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { AppController } from './app.controller';
import { MessagesModule } from './messages/messages.module';
import { AvitoModule } from './avito/avito.module';
import { CloudflaredModule } from './tunnel/cloudflared.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'public'),
    }),
    MessagesModule,
    AvitoModule,
    CloudflaredModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
