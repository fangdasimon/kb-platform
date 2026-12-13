import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setSessionForTest } from '../auth/session';
import ChatPage from './ChatPage.vue';

const encoder = new TextEncoder();

function sseResponse(frames: string[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) {
          controller.enqueue(encoder.encode(frame));
        }
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

function mountPage() {
  setSessionForTest({
    employeeId: 'employee-1',
    name: 'Employee',
    roles: { platformAdmin: false, knowledgeAdmin: false },
    directDepartments: [],
    csrfToken: 'csrf-1',
  });
  return mount(ChatPage);
}

afterEach(() => {
  vi.unstubAllGlobals();
  setSessionForTest(null);
});

describe('ChatPage', () => {
  it('streams an answer and renders its sources', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: answer\ndata: {"text":"年假有 10 天"}\n\n',
            'event: references\ndata: [{"chunkId":"chunk-1","documentId":"doc-1","title":"员工手册","similarity":0.9}]\n\n',
            'event: complete\ndata: {"messageId":"msg-1","answer":"年假有 10 天","references":[{"chunkId":"chunk-1","documentId":"doc-1","title":"员工手册","similarity":0.9}]}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();

    await wrapper.find('#chat-input').setValue('年假有几天？');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('年假有 10 天'));

    expect(wrapper.text()).toContain('年假有几天？');
    expect(wrapper.text()).toContain('员工手册');
    expect(wrapper.text()).toContain('参考来源');
    wrapper.unmount();
  });

  it('shows a friendly error when the stream fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: error\ndata: {"code":"QA_FAILED","message":"抱歉，处理失败，请稍后重试。"}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();

    await wrapper.find('#chat-input').setValue('测试问题');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('抱歉，回答失败'));

    wrapper.unmount();
  });

  it('hides citation tags even when they are split across tokens', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: answer\ndata: {"text":"年假有 10 天"}\n\n',
            'event: answer\ndata: {"text":"<ref id="}\n\n',
            'event: answer\ndata: {"text":"\\"c1\\"/>"}\n\n',
            'event: complete\ndata: {"messageId":"msg-1","answer":"年假有 10 天<ref id=\\"c1\\"/>","references":[]}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();
    await wrapper.find('#chat-input').setValue('年假有几天？');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('年假有 10 天'));

    expect(wrapper.text()).not.toContain('<ref');
    wrapper.unmount();
  });

  it('hides partial citation prefixes when the stream ends early', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: answer\ndata: {"text":"年假有 10 天<"}\n\n',
            'event: answer\ndata: {"text":"re"}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();
    await wrapper.find('#chat-input').setValue('年假有几天？');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('年假有 10 天'));

    expect(wrapper.text()).not.toContain('<re');
    expect(wrapper.text()).not.toContain('<ref');
    wrapper.unmount();
  });

  it('hides partial citation prefixes after an error and strips closing tags', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: answer\ndata: {"text":"年假有 10 天<ref id="}\n\n',
            'event: error\ndata: {"code":"QA_FAILED","message":"抱歉，处理失败，请稍后重试。"}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();
    await wrapper.find('#chat-input').setValue('年假有几天？');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('抱歉，回答失败'));
    expect(wrapper.text()).not.toContain('<ref');

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: complete\ndata: {"messageId":"m","answer":"年假有 10 天</ref>","references":[]}\n\n',
          ]),
        ),
    );
    const clean = mountPage();
    await clean.find('#chat-input').setValue('年假有几天？');
    await clean.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(clean.text()).toContain('年假有 10 天'));
    expect(clean.text()).not.toContain('</ref>');
    clean.unmount();
    wrapper.unmount();
  });

  it('does not send on Shift+Enter or while an IME is composing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        sseResponse([
          'event: complete\ndata: {"messageId":"msg-1","answer":"答案","references":[]}\n\n',
        ]),
      );
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = mountPage();
    const input = wrapper.find('#chat-input');
    await input.setValue('问题');

    await input.trigger('keydown', { key: 'Enter', shiftKey: true });
    await input.trigger('keydown', { key: 'Enter', isComposing: true });
    await flushPromises();
    expect(fetchMock).not.toHaveBeenCalled();

    await input.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    wrapper.unmount();
  });

  it('stops a stream and shows a stopped state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const wrapper = mountPage();
    await wrapper.find('#chat-input').setValue('问题');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await wrapper.find('button[aria-label="停止生成"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('已停止生成。'));
    wrapper.unmount();
  });

  it('retries the last question after an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          sseResponse([
            'event: error\ndata: {"code":"QA_FAILED","message":"抱歉，处理失败，请稍后重试。"}\n\n',
          ]),
        )
        .mockResolvedValueOnce(
          sseResponse([
            'event: complete\ndata: {"messageId":"msg-2","answer":"重试成功","references":[]}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();
    await wrapper.find('#chat-input').setValue('年假有几天？');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('抱歉，回答失败'));

    await wrapper
      .findAll('button')
      .find((button) => button.text() === '重试')!
      .trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('重试成功'));
    wrapper.unmount();
  });

  it('starts a new conversation and clears messages', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'event: complete\ndata: {"messageId":"msg-1","answer":"答案","references":[]}\n\n',
          ]),
        ),
    );
    const wrapper = mountPage();
    await wrapper.find('#chat-input').setValue('问题');
    await wrapper.find('button[aria-label="发送"]').trigger('click');
    await flushPromises();
    await vi.waitFor(() => expect(wrapper.text()).toContain('答案'));

    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('新对话'))!
      .trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('问制度，直接得到带引用的答案');
    expect(wrapper.findAll('.chat-message')).toHaveLength(0);
    wrapper.unmount();
  });
});
