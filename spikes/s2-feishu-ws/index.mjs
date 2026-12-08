// S2: 验证飞书长连接、事件接收、去重
// 用法:
//   export FEISHU_APP_ID=cli_xxx FEISHU_APP_SECRET=xxx
//   node index.mjs
// 然后在飞书里给机器人发消息；断网 30s 再恢复，观察是否重连。
import * as lark from "@larksuiteoapi/node-sdk";

const appId = process.env.FEISHU_APP_ID;
const appSecret = process.env.FEISHU_APP_SECRET;
if (!appId || !appSecret) {
  console.error("[fail] set FEISHU_APP_ID and FEISHU_APP_SECRET");
  process.exit(2);
}

// 1) 先用 REST 验证凭证是否有效
const res = await fetch(
  "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  }
);
const body = await res.json();
if (body.code !== 0) {
  console.error(`[fail] credential check: code=${body.code} msg=${body.msg}`);
  process.exit(1);
}
console.log(`[ok] credentials valid; tenant_access_token ttl=${body.expire}s`);

// 2) 长连接 + 事件去重
const seen = new Map();
const isDuplicate = (id) => {
  const now = Date.now();
  if (seen.has(id)) return true;
  seen.set(id, now);
  for (const [key, ts] of seen) if (now - ts > 10 * 60_000) seen.delete(key);
  return false;
};

const dispatcher = new lark.EventDispatcher({}).register({
  "im.message.receive_v1": async (data) => {
    // SDK 不同版本可能传外层 body 或已解包的 event，两种都兼容
    const header = data?.header ?? {};
    const event = data?.event ?? data ?? {};
    const message = event.message ?? {};
    const eventId = header.event_id ?? event.event_id ?? "unknown";

    console.log(
      `[event] id=${eventId} duplicate=${isDuplicate(eventId)} type=${message.message_type ?? "?"} chat=${message.chat_id ?? "?"}`
    );
    console.log(`        content=${String(message.content ?? "").slice(0, 200)}`);
  },
});

const ws = new lark.WSClient({ appId, appSecret, loggerLevel: lark.LoggerLevel.info });
ws.start({ eventDispatcher: dispatcher });
console.log("[ok] WS client started. Send a message to the bot; Ctrl+C to stop.");
console.log("[test] disconnect network for 30s, reconnect, then send again — expect a reconnect log and no crash.");
