export const FEISHU_MESSENGER = Symbol('FEISHU_MESSENGER');

export interface FeishuMessenger {
  replyText(messageId: string, text: string): Promise<void>;
}
