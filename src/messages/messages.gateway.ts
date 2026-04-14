import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { MessagesStreamService, StreamEvent } from './messages-stream.service';
import { OnModuleInit } from '@nestjs/common';

@WebSocketGateway({
  cors: {
    origin: true,
    credentials: true,
  },
})
export class MessagesGateway implements OnModuleInit, OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  constructor(private readonly stream: MessagesStreamService) {}

  onModuleInit() {
    this.stream.events().subscribe((event) => this.broadcast(event));
  }

  handleConnection(client: Socket) {
    client.emit('snapshot', this.stream.snapshot());
  }

  @SubscribeMessage('ping')
  handlePing(@MessageBody() message: string, @ConnectedSocket() client: Socket) {
    client.emit('pong', { message, at: Date.now() });
  }

  private broadcast(event: StreamEvent) {
    this.server.emit(event.type, event.payload);
  }
}
