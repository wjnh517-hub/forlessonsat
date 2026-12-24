// 필수 패키지: web-push, @netlify/blobs
// Netlify 환경변수에 VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY 설정 필요

const STORE_NAME = 'push-subscriptions';
const SUBS_KEY = 'all-subs';

exports.handler = async (event) => {
    const headers = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'POST, OPTIONS'
    };

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 204, headers, body: '' };
    }

    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
    }

    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;

    if (!publicKey || !privateKey) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'VAPID keys are not configured in Netlify environment variables.' })
        };
    }

    try {
        // ES Module 패키지(ERR_REQUIRE_ESM) 호환을 위해 dynamic import 사용
        const webpushMod = await import('web-push');
        const webpush = webpushMod.default || webpushMod;

        const blobsMod = await import('@netlify/blobs');
        const getStore = blobsMod.getStore || blobsMod.default?.getStore;

        webpush.setVapidDetails('mailto:admin@example.com', publicKey, privateKey);

        const body = JSON.parse(event.body || '{}');
        const store = getStore(STORE_NAME);

        let subscriptions = await store.get(SUBS_KEY, { type: 'json' });
        if (!subscriptions || typeof subscriptions !== 'object') {
            subscriptions = {};
        }

        // 1. 기기 푸시 구독 정보 저장
        if (body.action === 'subscribe' && body.subscription) {
            const key = body.userId || body.subscription.endpoint;
            subscriptions[key] = body.subscription;

            await store.setJSON(SUBS_KEY, subscriptions);

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({
                    ok: true,
                    count: Object.keys(subscriptions).length
                })
            };
        }

        // 2. 구독 해제
        if (body.action === 'unsubscribe' && body.userId) {
            if (subscriptions[body.userId]) {
                delete subscriptions[body.userId];
                await store.setJSON(SUBS_KEY, subscriptions);
            }
            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({ ok: true })
            };
        }

        // 3. 웹푸시 발송 (targetUserIds 배열이 있으면 해당 회원만, 없으면 전체 발송)
        if (body.action === 'broadcast') {
            const payload = JSON.stringify({
                title: body.title || '김보형코치 토요일 주말레슨',
                body: body.body || '새로운 알림이 있습니다.',
                url: body.url || './'
            });

            const allEntries = Object.entries(subscriptions);
            const targetSet = Array.isArray(body.targetUserIds) ? new Set(body.targetUserIds) : null;
            const entries = targetSet
                ? allEntries.filter(([key]) => targetSet.has(key))
                : allEntries;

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

            return {
                statusCode: 200,
                headers,
                body: JSON.stringify({
                    ok: true,
                    total: entries.length,
                    results
                })
            };
        }

        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid action' }) };
    } catch (err) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: err.message })
        };
    }
};