<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';

import { ApiError } from '../api/client';
import { type QaReference, QaStreamError, streamQuestion } from '../api/qa';
import AppIcon from '../components/AppIcon.vue';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  references: QaReference[];
  state: 'streaming' | 'done' | 'error';
  error?: string;
}

const SESSION_KEY = 'kb.chat.session';
const EXAMPLES = ['年假有几天？', '报销流程是什么？', '出差住宿标准是多少？'];

function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function loadSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) {
      return existing;
    }
  } catch {
    // Private mode or blocked storage: keep an in-memory session.
  }
  const id = newId();
  try {
    sessionStorage.setItem(SESSION_KEY, id);
  } catch {
    // Ignore storage failures; the backend still keeps conversation context
    // for this page lifetime.
  }
  return id;
}

const sessionId = ref(loadSessionId());
const messages = ref<ChatMessage[]>([]);
const input = ref('');
const streaming = ref(false);
const chatScroll = ref<HTMLElement | null>(null);
const composer = ref<HTMLTextAreaElement | null>(null);
let controller: AbortController | null = null;

const canSend = computed(() => input.value.trim().length > 0 && !streaming.value);
const welcome = computed(() => messages.value.length === 0);

function scrollToBottom(): void {
  void nextTick(() => {
    const element = chatScroll.value;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  });
}

function displayText(message: ChatMessage): string {
  let text = message.text.replace(/<ref\b[^>]*\/?>/gi, '').replace(/<\/ref\s*>/gi, '');
  // Hide a tag that is still arriving. The tail may be `<`, `<r`, `<re`,
  // `<ref`, or `<ref id=`; only truncate when it is a real prefix.
  const open = text.toLowerCase().lastIndexOf('<');
  if (open >= 0) {
    const tail = text.slice(open).toLowerCase();
    if (!tail.includes('>') && /^<(?:r(?:e(?:f(?:\s[^>]*)?)?)?)?$/.test(tail)) {
      text = text.slice(0, open);
    }
  }
  return text.replace(/\n\n参考资料(?:（检索命中）)?：[\s\S]*$/, '').trim();
}

function friendlyError(error: unknown): string {
  if (error instanceof QaStreamError) {
    return error.code === 'UNKNOWN_EMPLOYEE'
      ? '未找到你的员工信息，请联系管理员完成组织架构同步。'
      : '抱歉，回答失败，请稍后重试。';
  }
  if (error instanceof ApiError) {
    if (error.code === 'CSRF_INVALID') {
      return '登录状态已变化，请刷新页面后重试。';
    }
    if (error.code === 'RATE_LIMITED') {
      return '请求太频繁，请稍后再试。';
    }
    if (error.status === 400) {
      return '问题格式不正确，请修改后重试。';
    }
    return '请求失败，请稍后重试。';
  }
  return '网络异常，请检查连接后重试。';
}

async function send(prompt = input.value): Promise<void> {
  const question = prompt.trim();
  if (question.length === 0 || streaming.value) {
    return;
  }
  input.value = '';
  messages.value.push({
    id: newId(),
    role: 'user',
    text: question,
    references: [],
    state: 'done',
  });
  messages.value.push({
    id: newId(),
    role: 'assistant',
    text: '',
    references: [],
    state: 'streaming',
  });
  const assistant = messages.value[messages.value.length - 1];
  if (!assistant) {
    return;
  }

  streaming.value = true;
  controller = new AbortController();
  scrollToBottom();
  try {
    const result = await streamQuestion(
      { question, sessionId: sessionId.value },
      {
        onAnswer: (token) => {
          assistant.text += token;
          scrollToBottom();
        },
        onReferences: (references) => {
          assistant.references = references;
          scrollToBottom();
        },
        onComplete: (complete) => {
          assistant.text = complete.answer;
          assistant.references = complete.references;
        },
      },
      controller.signal,
    );
    assistant.text = result.answer;
    assistant.references = result.references;
    assistant.state = 'done';
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      assistant.state = 'done';
      assistant.text = assistant.text || '已停止生成。';
    } else {
      assistant.state = 'error';
      assistant.error = friendlyError(error);
    }
  } finally {
    streaming.value = false;
    controller = null;
    scrollToBottom();
    composer.value?.focus();
  }
}

function stop(): void {
  controller?.abort();
}

function newChat(): void {
  controller?.abort();
  messages.value = [];
  input.value = '';
  sessionId.value = newId();
  try {
    sessionStorage.setItem(SESSION_KEY, sessionId.value);
  } catch {
    // In-memory only.
  }
  composer.value?.focus();
}

function retry(message: ChatMessage): void {
  if (streaming.value) {
    return;
  }
  const index = messages.value.findIndex((item) => item.id === message.id);
  const userMessage = index > 0 ? messages.value[index - 1] : undefined;
  if (!userMessage || userMessage.role !== 'user') {
    return;
  }
  const question = userMessage.text;
  messages.value.splice(index - 1, 2);
  void send(question);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) {
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void send();
  }
}

onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <section class="chat-page" :aria-busy="streaming">
    <div v-if="welcome" class="chat-welcome">
      <div class="welcome-mark"><AppIcon name="spark" :size="28" /></div>
      <h1>问制度，直接得到带引用的答案</h1>
      <p>覆盖公司制度、流程与规定。答案只来自你有权限查看的文档，并附参考来源。</p>
      <div class="example-grid">
        <button
          v-for="example in EXAMPLES"
          :key="example"
          type="button"
          class="example-card"
          @click="send(example)"
        >
          <AppIcon name="chat" :size="18" />
          <span>{{ example }}</span>
        </button>
      </div>
    </div>

    <div v-else ref="chatScroll" class="chat-scroll" aria-live="polite">
      <h1 class="sr-only">问答</h1>
      <article
        v-for="message in messages"
        :key="message.id"
        class="chat-message"
        :class="`is-${message.role}`"
      >
        <div class="message-avatar">{{ message.role === 'user' ? '你' : '知' }}</div>
        <div class="message-body">
          <div class="message-bubble">
            <p
              v-if="message.role === 'assistant' && message.state === 'streaming' && !message.text"
              class="typing"
            >
              正在检索公司制度…
            </p>
            <p v-else class="message-text">{{ displayText(message) }}</p>
            <p v-if="message.error" class="chat-error" role="alert">
              {{ message.error }}
              <button type="button" class="retry-button" @click="retry(message)">重试</button>
            </p>
          </div>
          <div v-if="message.references.length > 0" class="sources">
            <div class="sources-title">
              <AppIcon name="book" :size="15" />
              参考来源
            </div>
            <div class="source-list">
              <div
                v-for="(reference, index) in message.references"
                :key="reference.chunkId"
                class="source-card"
              >
                <span class="source-index">{{ index + 1 }}</span>
                <span class="source-title">{{ reference.title }}</span>
                <span class="source-score">排序分 {{ reference.similarity.toFixed(2) }}</span>
              </div>
            </div>
          </div>
        </div>
      </article>
    </div>

    <div class="composer-wrap">
      <div class="composer-toolbar">
        <button type="button" class="ghost-button" @click="newChat">
          <AppIcon name="plus" :size="16" />
          新对话
        </button>
      </div>
      <div class="composer">
        <label class="sr-only" for="chat-input">输入问题</label>
        <textarea
          id="chat-input"
          ref="composer"
          v-model="input"
          class="composer-input"
          rows="1"
          placeholder="问一个制度、流程或规定问题…"
          :disabled="streaming"
          @keydown="onKeydown"
        />
        <button
          v-if="streaming"
          type="button"
          class="composer-button is-stop"
          aria-label="停止生成"
          @click="stop"
        >
          <AppIcon name="stop" :size="18" />
        </button>
        <button
          v-else
          type="button"
          class="composer-button"
          aria-label="发送"
          :disabled="!canSend"
          @click="send()"
        >
          <AppIcon name="send" :size="18" />
        </button>
      </div>
      <p class="composer-hint">答案来自公司文档并随权限过滤 · Enter 发送，Shift+Enter 换行</p>
    </div>
  </section>
</template>
