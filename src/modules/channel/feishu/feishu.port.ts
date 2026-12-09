export const FEISHU_MESSENGER = Symbol('FEISHU_MESSENGER');

export interface FeishuMessenger {
  sendText(chatId: string, text: string): Promise<string>;
  updateText(messageId: string, text: string): Promise<void>;
}
