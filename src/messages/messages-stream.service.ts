import { Injectable } from '@nestjs/common';
import { Observable, ReplaySubject } from 'rxjs';

export type StreamEvent =
  | { type: 'message:new'; payload: AvitoMessagePayload }
  | { type: 'status'; payload: StreamStatusPayload }
  | { type: 'error-event'; payload: StreamErrorPayload };

export interface AvitoMessagePayload {
  id: string;
  text: string;
  contact: string;
  direction: 'incoming' | 'outgoing' | 'system';
  createdAt: number;
}

export interface StreamStatusPayload {
  level: 'info' | 'warn' | 'error' | 'ready';
  message: string;
  createdAt: number;
}

export interface StreamErrorPayload {
  message: string;
  createdAt: number;
}

@Injectable()
export class MessagesStreamService {
  private readonly eventsSubject = new ReplaySubject<StreamEvent>(100);
  private readonly messages: AvitoMessagePayload[] = [];
  private readonly maxHistory = 100;
  private targetContact = 'Рушан';

  events(): Observable<StreamEvent> {
    return this.eventsSubject.asObservable();
  }

  snapshot() {
    return {
      targetContact: this.targetContact,
      messages: [...this.messages],
    };
  }

  setTargetContact(targetContact: string) {
    this.targetContact = targetContact;
    this.emitStatus('info', `Отслеживается контакт: ${targetContact}`);
  }

  pushMessage(payload: AvitoMessagePayload) {
    this.messages.unshift(payload);
    this.messages.splice(this.maxHistory);
    this.eventsSubject.next({ type: 'message:new', payload });
  }

  emitStatus(level: StreamStatusPayload['level'], message: string) {
    this.eventsSubject.next({
      type: 'status',
      payload: { level, message, createdAt: Date.now() },
    });
  }

  emitError(message: string) {
    this.eventsSubject.next({
      type: 'error-event',
      payload: { message, createdAt: Date.now() },
    });
  }
}
