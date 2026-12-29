// 필수 패키지: web-push, @netlify/blobs
// Netlify 환경변수에 VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY 설정 필요

import { getStore } from '@netlify/blobs';

const STORE_NAME = 'push-subscriptions';
const SUBS_KEY = 'all-subs';
const CONFIG_KEY = 'auto-attendance-config';

const corsHeaders = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS'
};

export default async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('', { status: 204, headers: corsHeaders });
    }

    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;

    if (!publicKey || !privateKey) {
        return new Response(
            JSON.stringify({ error: 'VAPID keys are not configured in Netlify environment variables.' }),
            { status: 500, headers: corsHeaders }
        );
    }

    try {
        const webpushModule = await import('web-push');
        const webpush = webpushModule.default || webpushModule;
        webpush.setVapidDetails('mailto:admin@example.com', publicKey, privateKey);

        const store = getStore(STORE_NAME);
        let subscriptions = await store.get(SUBS_KEY, { type: 'json' });
        if (!subscriptions || typeof subscriptions !== 'object') {
            subscriptions = {};
        }

        // 자동 출석확인 알림 설정 조회 (GET)
        if (req.method === 'GET') {
            const config = (await store.get(CONFIG_KEY, { type: 'json' })) || {
                enabled: true,
                hour: 11,
                title: '금주 레슨 출석 확인',
                body: '오늘 토요일 레슨 참석 여부를 앱에서 체크해 주세요!'
            };
            return new Response(JSON.stringify({ ok: true, config }), {
                status: 200,
                headers: corsHeaders
            });
        }

        if (req.method !== 'POST') {
            return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
                status: 405,
                headers: corsHeaders
            });
        }

        const body = await req.json().catch(() => ({}));

        // 1. 기기 푸시 구독 정보 저장
        if (body.action === 'subscribe' && body.subscription) {
            const key = body.userId || body.subscription.endpoint;
            subscriptions[key] = body.subscription;
            await store.setJSON(SUBS_KEY, subscriptions);

            return new Response(
                JSON.stringify({ ok: true, count: Object.keys(subscriptions).length }),
                { status: 200, headers: corsHeaders }
            );
        }

        // 2. 구독 해제 (userId 및 endpoint 기준 모두 삭제)
        if (body.action === 'unsubscribe') {
            let changed = false;
            if (body.userId && subscriptions[body.userId]) {
                delete subscriptions[body.userId];
                changed = true;
            }
            if (body.endpoint) {
                for (const [k, sub] of Object.entries(subscriptions)) {
                    if (sub && sub.endpoint === body.endpoint) {
                        delete subscriptions[k];
                        changed = true;
                    }
                }
            }
            if (changed) {
                await store.setJSON(SUBS_KEY, subscriptions);
            }
            return new Response(JSON.stringify({ ok: true }), {
                status: 200,
                headers: corsHeaders
            });
        }
        
        // 3. 자동 출석확인 알림 설정 저장 (30분 단위 및 휴강일 옵션 포함)
        if (body.action === 'save_auto_config' && body.config) {
            const newConfig = {
                enabled: Boolean(body.config.enabled),
                hour: Number(body.config.hour ?? 11),
                minute: Number(body.config.minute ?? 0) === 30 ? 30 : 0,
                offDayAction: body.config.offDayAction === 'notify_off' ? 'notify_off' : 'skip',
                title: String(body.config.title || '금주 레슨 출석 확인'),
                body: String(body.config.body || '오늘 토요일 레슨 참석 여부를 앱에서 체크해 주세요!')
            };
            await store.setJSON(CONFIG_KEY, newConfig);
            return new Response(JSON.stringify({ ok: true, config: newConfig }), {
                status: 200,
                headers: corsHeaders
            });
        }

        // 4. 웹푸시 발송 (관리자 M001은 항상 동시 발송하여 수신 여부 확인)
        if (body.action === 'broadcast') {
            const payload = JSON.stringify({
                title: body.title || '김보형코치 토요일 주말레슨',
                body: body.body || '새로운 알림이 있습니다.',
                url: body.url || './'
            });

            const allEntries = Object.entries(subscriptions);
            let entries = allEntries;

            if (Array.isArray(body.targetUserIds)) {
                const targetSet = new Set(body.targetUserIds);
                // 관리자(M001) 항상 포함
                targetSet.add('M001');
                entries = allEntries.filter(([key]) => targetSet.has(key));
            }

            const results = [];
            let hasRemovedExpired = false;

            for (const [key, sub] of entries) {
                try {
                    await webpush.sendNotification(sub, payload);
                    results.push({ key, ok: true });
                } catch (err) {
                    if (err.statusCode === 410 || err.statusCode === 404) {
                        delete subscriptions[key];
                        hasRemovedExpired = true;
                    }
                    results.push({ key, ok: false, error: err.message });
                }
            }

            if (hasRemovedExpired) {
                await store.setJSON(SUBS_KEY, subscriptions);
            }

            return new Response(
                JSON.stringify({ ok: true, total: entries.length, results }),
                { status: 200, headers: corsHeaders }
            );
        }

        return new Response(JSON.stringify({ error: 'Invalid action' }), {
            status: 400,
            headers: corsHeaders
        });
    } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
            status: 500,
            headers: corsHeaders
        });
    }
};
