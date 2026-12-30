(function () {
    'use strict';
    const panel = document.getElementById('zijian-chat');
    const launcher = document.getElementById('chat-launcher');
    const header = launcher.closest('.site-header');
    const endpoint = window.APP_CONFIG.chatEndpoint;
    const select = selector => panel.querySelector(selector);
    const form = select('form');
    const input = select('textarea');
    const submit = select('.zc-submit');
    const close = select('.zc-close');
    const reset = select('.zc-reset');
    const start = select('.zc-start');
    const questions = select('.zc-questions');
    const scroll = select('.zc-scroll');
    const log = select('.zc-log');
    const small = matchMedia('(max-width: 768px)');
    const lang = () => document.body.dataset.lang === 'cn' ? 'cn' : 'en';
    const t = (cn, en) => lang() === 'cn' ? cn : en;
    let mode = '';
    let request = null;
    let history = [];
    let inertNodes = [];
    let modeCheck = 0;

    const examples = [
        ['第一次来，推荐我玩哪件作品？', 'Which project should I try first?'],
        ['如何把文字变成织物？', 'How can I turn letters into textiles?'],
        ['子健研究过 AI 如何影响设计吗？', 'How does AI change the way designers work?'],
        ['从网易到广美，他做过什么？', 'What did Zijian do at NetEase and GAFA?']
    ];

    function arrow(outward) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const path = document.createElementNS(svg.namespaceURI, 'path');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('viewBox', '0 0 24 24');
        path.setAttribute('d', outward ? 'M5 19 19 5M6 5h13v13' : 'M3 12h17m-7-7 7 7-7 7');
        svg.append(path);
        return svg;
    }

    function label(el, text) {
        el.title = text;
        el.setAttribute('aria-label', text);
    }

    function setMode(value) {
        mode = value;
        select('.zc-mode').textContent = ({
            local: t('本地资料检索 · 未连接 AI', 'Local search · AI is off'),
            glm: t('AI 回答可能有误', 'AI can make mistakes'),
            fallback: t('AI 暂不可用 · 已切换为本地检索', 'AI unavailable · Using local search'),
            offline: t('暂时无法连接对话服务', 'Unable to reach the server')
        })[mode] || t('正在连接…', 'Connecting…');
    }

    function refreshInput() {
        input.style.height = 'auto';
        input.style.height = Math.min(116, Math.max(44, input.scrollHeight)) + 'px';
        submit.disabled = !request && !input.value.trim();
        submit.classList.toggle('is-busy', !!request);
        label(submit, request ? t('停止回答', 'Stop') : t('发送', 'Send'));
    }

    function localize() {
        panel.lang = t('zh-CN', 'en');
        label(launcher, t('与子健的 AI 助手对话', 'Chat with Zijian’s AI assistant'));
        label(close, t('关闭对话', 'Close chat'));
        label(reset, t('新对话', 'New chat'));
        input.placeholder = t('想了解什么？', 'Ask about Zijian…');
        input.setAttribute('aria-label', t('输入问题', 'Your question'));
        log.setAttribute('aria-label', t('对话记录', 'Conversation'));
        select('.zc-intro').textContent = t('你好，想从哪里认识子健？\n可以先问问他的作品、课程或研究。',
            'Curious about Zijian’s work? Ask about his projects, teaching or research.');
        questions.replaceChildren();
        for (const pair of examples) {
            const button = document.createElement('button');
            button.type = 'button';
            const message = t(...pair);
            button.append(message, arrow(false));
            button.addEventListener('click', () => ask(message));
            questions.append(button);
        }
        setMode(mode);
        refreshInput();
    }

    function fitViewport() {
        if (panel.hidden) return;
        const viewport = small.matches ? window.visualViewport : null;
        const top = header.getBoundingClientRect().bottom;
        const right = document.documentElement.clientWidth - launcher.getBoundingClientRect().right;
        panel.style.setProperty('--launcher-right', right + 'px');
        panel.style.setProperty('--chat-top', top + (viewport?.offsetTop || 0) + 'px');
        if (small.matches) {
            panel.style.setProperty('--chat-height', (viewport?.height || window.innerHeight) - top + 'px');
        }
    }
    function updateDialog() {
        // On phones the panel covers the page below the still-interactive header.
        const coversPage = !panel.hidden && small.matches;
        document.documentElement.classList.toggle('zc-open', coversPage);
        if (coversPage && !inertNodes.length) {
            inertNodes = [...document.querySelectorAll('body > :is(main,footer):not([inert])')];
            for (const el of inertNodes) el.inert = true;
        } else if (!coversPage) {
            for (const el of inertNodes) el.inert = false;
            inertNodes = [];
        }
        fitViewport();
    }
    window.addEventListener('resize', fitViewport);
    window.visualViewport?.addEventListener('resize', fitViewport);
    window.visualViewport?.addEventListener('scroll', fitViewport);
    small.addEventListener('change', updateDialog);

    function openChat() {
        panel.hidden = false;
        launcher.setAttribute('aria-expanded', 'true');
        updateDialog();
        refreshInput();
        (small.matches ? close : input).focus({ preventScroll: true });
        if (request || log.children.length) return;
        const id = ++modeCheck;
        fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(10000) }).then(async response => {
            if (!response.ok) throw new Error();
            const data = await response.json();
            if (!['local', 'glm'].includes(data.mode)) throw new Error();
            if (id === modeCheck) setMode(data.mode);
        }).catch(() => { if (id === modeCheck) setMode('offline'); });
    }

    function hideChat() {
        if (panel.hidden) return;
        const restoreFocus = panel.contains(document.activeElement);
        panel.hidden = true;
        updateDialog();
        launcher.setAttribute('aria-expanded', 'false');
        if (restoreFocus) launcher.focus({ preventScroll: true });
    }

    function newChat() {
        request?.abort();
        request = null;
        history = [];
        input.value = '';
        log.replaceChildren();
        reset.hidden = true;
        start.hidden = false;
        scroll.scrollTop = 0;
        if (mode === 'fallback' || mode === 'offline') setMode('');
        openChat();
    }

    function sourceLink(item) {
        const url = new URL(item.url, location.origin);
        if (url.origin !== location.origin && url.protocol !== 'https:') return null;
        const link = document.createElement('a');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'zc-link';
        if (item.image?.startsWith('/Assets/')) {
            const img = new Image();
            img.src = item.image;
            img.alt = '';
            img.addEventListener('error', () => img.remove());
            link.append(img);
        }
        link.append(item.title, arrow(true));
        return link;
    }

    async function readStream(response, onEvent) {
        if (!response.headers.get('content-type')?.includes('text/event-stream')) throw new Error();
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let pending = '';
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) throw new Error('Interrupted');
                const lines = (pending + value).split('\n');
                pending = lines.pop();
                for (const line of lines) {
                    if (!line.startsWith('data:')) continue;
                    const event = JSON.parse(line.slice(5));
                    if (event.type === 'done') return;
                    if (event.type === 'error') throw new Error('Request failed');
                    onEvent(event);
                }
            }
        } finally {
            reader.releaseLock();
        }
    }

    async function ask(message) {
        if (request || !message.trim()) return;
        modeCheck++;
        const controller = new AbortController();
        request = controller;
        start.hidden = true;
        reset.hidden = false;
        input.value = '';
        refreshInput();
        if (small.matches) input.blur();
        else input.focus({ preventScroll: true });
        const question = document.createElement('p');
        question.className = 'zc-ask';
        question.textContent = message;
        const result = document.createElement('div');
        result.className = 'zc-result';
        result.setAttribute('aria-busy', 'true');
        const answer = document.createElement('p');
        result.append(answer);
        log.append(question, result);
        scroll.scrollTop = scroll.scrollHeight;
        let status;
        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
                body: JSON.stringify({ message, history, lang: lang() }),
                signal: controller.signal
            });
            status = response.status;
            await readStream(response, event => {
                if (request !== controller) return;
                const stick = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;
                if (event.type === 'mode') {
                    setMode(event.mode);
                    if (event.mode === 'fallback') answer.textContent = '';
                }
                if (event.type === 'delta') answer.textContent += event.text;
                if (event.type === 'sources') {
                    for (const item of event.sources) {
                        const link = sourceLink(item);
                        if (link) result.append(link);
                    }
                }
                if (stick) scroll.scrollTop = scroll.scrollHeight;
            });
            if (request !== controller) return;
            history.push({ role: 'user', content: message }, { role: 'assistant', content: answer.textContent });
            history = history.slice(-6);
        } catch {
            if (request !== controller) return;
            if (!answer.textContent) answer.remove();
            const notice = document.createElement('small');
            notice.textContent = controller.signal.aborted ? t('已停止回答', 'Stopped')
                : status === 429 ? t('提问较多，请一分钟后再试。', 'Please try again in a minute.')
                : t('回答中断，请重试。', 'Connection interrupted. Please try again.');
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'zc-retry';
            retry.textContent = t('重新提问', 'Try again');
            retry.addEventListener('click', () => {
                if (request) return;
                retry.remove();
                ask(message);
            });
            result.append(notice, retry);
            scroll.scrollTop = scroll.scrollHeight;
        } finally {
            if (request === controller) {
                request = null;
                result.setAttribute('aria-busy', 'false');
                refreshInput();
            }
        }
    }

    launcher.addEventListener('click', () => {
        if (panel.hidden) openChat();
        else hideChat();
    });
    close.addEventListener('click', hideChat);
    reset.addEventListener('click', newChat);
    // Dismiss on a completed tap, never on the press that starts a drag or text selection.
    let press = null;
    document.addEventListener('pointerdown', e => {
        press = panel.hidden ? null : { x: e.clientX, y: e.clientY, inside: panel.contains(e.target) };
    }, true);
    document.addEventListener('click', e => {
        const origin = press;
        press = null;
        if (panel.hidden || e.target.closest('#chat-launcher, .lang-btn, .theme-toggle')) return;
        if (origin && e.detail && (origin.inside !== panel.contains(e.target)
            || Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 8)) return;
        if (panel.contains(e.target)) {
            // On phones, the unused area below the conversation is the backdrop.
            if (small.matches && e.target === scroll) hideChat();
            return;
        }
        hideChat();
    }, true);
    document.addEventListener('keydown', e => {
        if (panel.hidden) return;
        if (e.key === 'Escape' && !e.isComposing) hideChat();
    });
    input.addEventListener('input', refreshInput);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            if (!request) ask(input.value.trim());
        }
    });
    form.addEventListener('submit', e => {
        e.preventDefault();
        if (!request) ask(input.value.trim());
    });
    submit.addEventListener('click', e => {
        if (request) { e.preventDefault(); request.abort(); }
    });

    document.addEventListener('DOMContentLoaded', () => {
        const langParam = new URLSearchParams(location.search).get('lang');
        if (['en', 'cn'].includes(langParam)) {
            document.querySelector('.lang-btn[data-lang="' + langParam + '"]').click();
        }
        localize();
        new MutationObserver(localize).observe(document.body, { attributeFilter: ['data-lang'] });
    }, { once: true });
})();
