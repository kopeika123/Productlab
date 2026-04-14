import { ParsedMessage } from './avito.types';

interface ExtractedMessage {
  text: string;
  id?: string;
  direction?: 'incoming' | 'outgoing' | 'system';
  createdAt?: string | number;
}

export function normalizeContactName(raw: string | undefined | null) {
  return (raw ?? '').replace(/\s+/g, ' ').trim();
}

export function buildMessageId(message: ExtractedMessage, index: number) {
  const createdAt = typeof message.createdAt === 'number' ? message.createdAt : String(message.createdAt ?? '');
  return `${index}:${message.direction ?? 'system'}:${createdAt}:${message.text}`;
}

export function toParsedMessages(contact: string, extractedMessages: ExtractedMessage[]): ParsedMessage[] {
  return extractedMessages
    .map((message, index) => ({
      id: message.id ?? buildMessageId(message, index),
      text: message.text.trim(),
      contact,
      direction: message.direction ?? 'incoming',
      createdAt:
        typeof message.createdAt === 'number'
          ? message.createdAt
          : message.createdAt
            ? new Date(message.createdAt).getTime()
            : Date.now(),
    }))
    .filter((message) => Boolean(message.text));
}

export function parseDirection(raw: string | null | undefined): ExtractedMessage['direction'] | undefined {
  if (raw === 'incoming' || raw === 'outgoing' || raw === 'system') {
    return raw;
  }

  return undefined;
}
