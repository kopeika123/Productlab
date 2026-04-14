export interface ParsedMessage {
  id: string;
  text: string;
  contact: string;
  direction: 'incoming' | 'outgoing' | 'system';
  createdAt: number;
}

export interface AvitoConfig {
  loginUrl: string;
  messagesUrl: string;
  email?: string;
  password?: string;
  targetContact: string;
  headless: boolean;
  userDataDir: string;
  pollIntervalMs: number;
  navigationTimeoutMs: number;
  executablePath?: string;
}
