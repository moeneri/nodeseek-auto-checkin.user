// ==UserScript==
// @name         NodeSeek 自动签到
// @namespace    https://github.com/moeneri/nodeseek-auto-checkin.user
// @version      1.0.4
// @description  NodeSeek 每日自动签到脚本
// @author       moeneri
// @homepageURL  https://github.com/moeneri/nodeseek-auto-checkin.user
// @supportURL   https://github.com/moeneri/nodeseek-auto-checkin.user/issues
// @updateURL    https://raw.githubusercontent.com/moeneri/nodeseek-auto-checkin.user/main/nodeseek-auto-checkin.user.js
// @downloadURL  https://raw.githubusercontent.com/moeneri/nodeseek-auto-checkin.user/main/nodeseek-auto-checkin.user.js
// @match        https://www.nodeseek.com/*
// @icon         https://www.nodeseek.com/favicon.ico
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @run-at       document-end
// @license      MIT
// ==/UserScript==

(function () {
    'use strict';

    // 基础配置：仅保留签到所需的接口、重试和超时参数。
    const CONFIG = {
        API_URL: 'https://www.nodeseek.com/api/attendance',
        STORAGE_KEY: 'ns_auto_checkin_last_date',
        RANDOM_MODE: true,
        INITIAL_DELAY_MS: 2500,
        RETRY_DELAY_MS: 1500,
        MAX_ROUNDS: 2,
        PAGE_TRANSPORT_TIMEOUT_MS: 15000
    };
    // 运行时可注入调试参数，便于本地测试时覆盖默认延迟。
    const RUNTIME = globalThis.__NS_AUTO_CHECKIN_RUNTIME__ || {};

    // 使用本地日期，避免 UTC 时区导致“今天已签到”判断出错。
    const getToday = () => {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const hasCheckedIn = () => {
        try {
            return GM_getValue(CONFIG.STORAGE_KEY) === getToday();
        } catch {
            return false;
        }
    };

    const markCheckedInToday = () => {
        GM_setValue(CONFIG.STORAGE_KEY, getToday());
    };

    const notify = (title, text) => {
        try {
            GM_notification({ title, text, timeout: 5000 });
        } catch {
            console.log(`[NodeSeek Auto Check-in] ${title}: ${text}`);
        }
    };

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
    const getInitialDelayMs = () => Number(RUNTIME.initialDelayMs ?? CONFIG.INITIAL_DELAY_MS);
    const getRetryDelayMs = () => Number(RUNTIME.retryDelayMs ?? CONFIG.RETRY_DELAY_MS);
    const getMaxRounds = () => Number(RUNTIME.maxRounds ?? CONFIG.MAX_ROUNDS);
    const getPageTransportTimeoutMs = () => Number(RUNTIME.pageTransportTimeoutMs ?? CONFIG.PAGE_TRANSPORT_TIMEOUT_MS);
    const isChallengeText = (text) => /just a moment|enable javascript and cookies to continue|cf_chl|cf-ray|cf-mitigated/i.test(text || '');
    const isAlreadyCheckedInMessage = (message) => /\u5df2\u5b8c\u6210|\u5df2\u7b7e\u5230|already/i.test(message || '');
    const isPendingCheckinMessage = (message) => /\u7b7e\u5230|\u9886\u53d6\u9e21\u817f|check[\s-]?in/i.test(message || '');

    // 兼容多种页面形态，尽量从 cookie、meta、内联脚本里提取 CSRF。
    const getCSRFToken = () => {
        const cookieMatch = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
        if (cookieMatch) return cookieMatch[1];

        const meta = document.querySelector('meta[name="csrf-token"]');
        if (meta) return meta.getAttribute('content');

        const scripts = document.querySelectorAll('script');
        for (const script of scripts) {
            const text = script.textContent || '';
            const scriptMatch = text.match(/csrfToken['":\s]+['"]([^'"]+)['"]/);
            if (scriptMatch) return scriptMatch[1];
        }

        return null;
    };

    // 页面如果还停留在 Cloudflare 挑战页，先不要立刻发签到请求。
    const isChallengePage = () => {
        const title = document.title || '';
        const bodyText = document.body && typeof document.body.textContent === 'string' ? document.body.textContent : '';
        return isChallengeText(title) || isChallengeText(bodyText);
    };

    // 优先读取页面上真实可见的签到状态；只有状态不明确时，才退回到本地记录。
    const getPageCheckinState = () => {
        const selector = 'button, [role="button"], a.btn, [class*="btn"], [class*="attendance"], [class*="checkin"], [data-action*="attendance"], [data-action*="checkin"]';
        const elements = Array.from(document.querySelectorAll(selector) || []);
        const texts = elements
            .map(element => (element && typeof element.textContent === 'string' ? element.textContent.trim() : ''))
            .filter(Boolean)
            .map(text => text.replace(/\s+/g, ' '));

        if (texts.some(text => isAlreadyCheckedInMessage(text))) {
            return 'already';
        }

        if (texts.some(text => isPendingCheckinMessage(text))) {
            return 'pending';
        }

        return 'unknown';
    };

    // 依次准备两种请求形式：表单 POST 和 JSON POST。
    const buildRequestPlans = (csrfToken) => {
        const baseHeaders = {
            'Accept': 'application/json, text/plain, */*',
            'X-Requested-With': 'XMLHttpRequest'
        };
        const formHeaders = {
            ...baseHeaders,
            'Content-Type': 'application/x-www-form-urlencoded'
        };
        const jsonHeaders = {
            ...baseHeaders,
            'Content-Type': 'application/json'
        };

        if (csrfToken) {
            formHeaders['X-CSRF-Token'] = csrfToken;
            jsonHeaders['X-CSRF-Token'] = csrfToken;
        }

        return [
            {
                name: 'form',
                url: CONFIG.API_URL,
                options: {
                    method: 'POST',
                    headers: formHeaders,
                    credentials: 'include',
                    body: `random=${String(CONFIG.RANDOM_MODE)}`
                }
            },
            {
                name: 'json-query',
                url: `${CONFIG.API_URL}?random=${String(CONFIG.RANDOM_MODE)}`,
                options: {
                    method: 'POST',
                    headers: jsonHeaders,
                    credentials: 'include',
                    body: JSON.stringify({ content: [] })
                }
            }
        ];
    };

    // 统一解析接口返回，区分成功、已签到、挑战页和非 JSON 响应。
    const parseAttendancePayload = (status, rawText) => {
        if (isChallengeText(rawText) || status === 403) {
            return { kind: 'challenge', rawText };
        }

        try {
            const data = JSON.parse(rawText);
            if (data?.success) {
                return { kind: 'success', data };
            }
            if (isAlreadyCheckedInMessage(data?.message)) {
                return { kind: 'already', data };
            }
            return { kind: 'unexpected', data };
        } catch {
            return { kind: 'non_json', rawText };
        }
    };

    const parseAttendanceResponse = async (response) => {
        const rawText = await response.text();
        return parseAttendancePayload(response.status, rawText);
    };

    // 生成简短失败摘要，方便弹窗或控制台快速定位问题。
    const summarizeResult = (result) => {
        if (!result) return 'no-result';
        if (result.kind === 'error') {
            return `${result.plan}:${result.message}`;
        }
        if (result.data?.message) {
            return `${result.plan}/${result.status}/${result.kind}: ${String(result.data.message).slice(0, 80)}`;
        }
        return `${result.plan}/${result.status}/${result.kind}`;
    };

    // 单次请求的安全执行器：即使 fetch 抛错，也不会中断整个签到流程。
    const executeRequestPlan = async (plan) => {
        try {
            const response = await fetch(plan.url, plan.options);
            const result = await parseAttendanceResponse(response);
            return { ...result, plan: plan.name, status: response.status };
        } catch (error) {
            return {
                kind: 'error',
                plan: plan.name,
                status: 0,
                message: String(error && error.message ? error.message : error)
            };
        }
    };

    // 当脚本环境里的 fetch 被拦截时，退回到页面内表单提交。
    const submitViaPageForm = ({ csrfToken }) => new Promise((resolve) => {
        if (!document.body || typeof document.createElement !== 'function') {
            resolve({ status: 0, rawText: '', error: new Error('document.body unavailable') });
            return;
        }

        const frameName = `ns-auto-checkin-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const iframe = document.createElement('iframe');
        const form = document.createElement('form');
        iframe.name = frameName;
        iframe.style.display = 'none';
        form.method = 'POST';
        form.action = CONFIG.API_URL;
        form.target = frameName;
        form.style.display = 'none';

        const appendHiddenInput = (name, value) => {
            const input = document.createElement('input');
            input.type = 'hidden';
            input.name = name;
            input.value = String(value);
            form.appendChild(input);
        };

        appendHiddenInput('random', String(CONFIG.RANDOM_MODE));
        if (csrfToken) {
            appendHiddenInput('csrf_token', csrfToken);
            appendHiddenInput('_token', csrfToken);
        }

        let settled = false;
        let submitted = false;
        const cleanup = () => {
            iframe.remove();
            form.remove();
        };
        const finalize = (payload) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cleanup();
            resolve(payload);
        };
        const readFrameText = () => {
            const doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document);
            if (!doc) {
                return { href: '', rawText: '' };
            }
            const href = iframe.contentWindow && iframe.contentWindow.location ? iframe.contentWindow.location.href : '';
            const rawText = (doc.body && (doc.body.textContent || doc.body.innerText)) || (doc.documentElement && doc.documentElement.textContent) || '';
            return { href, rawText };
        };
        const handleLoad = () => {
            if (!submitted) return;
            try {
                const { href, rawText } = readFrameText();
                if (!rawText.trim() && href === 'about:blank') {
                    return;
                }
                finalize({ status: 200, rawText });
            } catch (error) {
                finalize({ status: 0, rawText: '', error });
            }
        };
        const timer = setTimeout(() => {
            finalize({ status: 0, rawText: '', error: new Error('page transport timed out') });
        }, getPageTransportTimeoutMs());

        iframe.addEventListener('load', handleLoad);
        document.body.appendChild(iframe);
        document.body.appendChild(form);
        submitted = true;
        form.submit();
    });

    // 运行页面表单兜底链路，并沿用同一套响应解析逻辑。
    const runPageTransport = async ({ csrfToken }) => {
        const pageTransport = typeof RUNTIME.pageTransport === 'function' ? RUNTIME.pageTransport : submitViaPageForm;
        const payload = await pageTransport({ csrfToken, url: CONFIG.API_URL, randomMode: CONFIG.RANDOM_MODE });
        const status = Number(payload && payload.status ? payload.status : 0);
        const rawText = payload && typeof payload.rawText === 'string' ? payload.rawText : '';
        const result = parseAttendancePayload(status, rawText);
        return { ...result, plan: 'page-form', status, transportError: payload && payload.error ? String(payload.error) : '' };
    };

    // 主流程：延迟启动 -> 常规请求重试 -> 页面表单兜底 -> 记录结果。
    const doCheckin = async () => {
        try {
            const initialDelayMs = getInitialDelayMs();
            if (initialDelayMs > 0) {
                await sleep(initialDelayMs);
            }

            if (isChallengePage()) {
                await sleep(getRetryDelayMs());
            }

            const pageState = getPageCheckinState();
            if (pageState === 'already') {
                markCheckedInToday();
                console.log('[NodeSeek Auto Check-in] Page state shows already checked in today');
                return;
            }

            if (pageState === 'unknown' && hasCheckedIn()) {
                console.log('[NodeSeek Auto Check-in] Local record shows check-in already handled today');
                return;
            }

            let lastResult = null;
            const maxRounds = Math.max(1, getMaxRounds());

            for (let round = 0; round < maxRounds; round++) {
                const requestPlans = buildRequestPlans(getCSRFToken());
                for (const plan of requestPlans) {
                    const result = await executeRequestPlan(plan);
                    lastResult = result;

                    if (result.kind === 'success') {
                        markCheckedInToday();
                        notify('NodeSeek Auto Check-in', result.data.message || 'Check-in succeeded');
                        console.log('[NodeSeek Auto Check-in] Check-in succeeded:', result.data);
                        return;
                    }

                    if (result.kind === 'already') {
                        markCheckedInToday();
                        console.log('[NodeSeek Auto Check-in] Already checked in today');
                        return;
                    }
                }

                if (round < maxRounds - 1) {
                    await sleep(getRetryDelayMs());
                }
            }

            const pageResult = await runPageTransport({ csrfToken: getCSRFToken() });
            lastResult = pageResult;
            if (pageResult.kind === 'success') {
                markCheckedInToday();
                notify('NodeSeek Auto Check-in', pageResult.data.message || 'Check-in succeeded');
                console.log('[NodeSeek Auto Check-in] Check-in succeeded via page-form:', pageResult.data);
                return;
            }
            if (pageResult.kind === 'already') {
                markCheckedInToday();
                console.log('[NodeSeek Auto Check-in] Already checked in today via page-form');
                return;
            }

            console.warn('[NodeSeek Auto Check-in] Unexpected response:', lastResult);
            notify('NodeSeek Auto Check-in', `Check-in failed: ${summarizeResult(lastResult)}`);
        } catch (error) {
            console.error('[NodeSeek Auto Check-in] Check-in failed:', error);
            notify('NodeSeek Auto Check-in', `Check-in failed: ${String(error && error.message ? error.message : error)}`);
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            void doCheckin();
        }, { once: true });
    } else {
        void doCheckin();
    }
})();
