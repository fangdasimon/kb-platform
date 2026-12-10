export const CHAT_PROVIDER = Symbol('CHAT_PROVIDER');

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatCompletionOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface ChatProvider {
  stream(messages: ChatMessage[]): AsyncIterable<string>;
  complete(messages: ChatMessage[], options?: ChatCompletionOptions): Promise<string>;
}
