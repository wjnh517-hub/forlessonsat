// 필요 패키지: npm install web-push
// Netlify 환경변수에 VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY 설정 필요
const webpush = require('web-push');

// 메모리 예시 (실운영 시 DB/Blobs/Supabase 등에 구독정보 저장 권장)
const subscriptions = new Map();

exports.handler = async (event) => {
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, body: 'Method Not Allowed' };
    }

    const publicKey = process.env.BBg2TnBuOltikiN1IMJ12665Ve0ECgkXXWUMAg6HvGG8FMVXbtcOr8noiSvusTlItHB_-hadbJNE0ONczn4pL80;
    const privateKey = process.env.kBK6fxI4DEWmjkc-SEa2T1kFZywCnvKYN5drof1Yi2w;

    if (!publicKey || !privateKey) {
        return {
            statusCode: 500,
            body: JSON.stringify({ error: 'VAPID keys are not configured.' })
        };
    }

    webpush.setVapidDetails('mailto:admin@example.com', publicKey, privateKey);

    try {
        const body = JSON.parse(event.body || '{}');

        if (body.action === 'subscribe' && body.subscription) {
            subscriptions.set(body.userId || body.subscription.endpoint, body.subscription);
            return {
                statusCode: 200,
                body: JSON.stringify({ ok: true, count: subscriptions.size })
            };
        }

        if (body.action === 'broadcast') {
            const payload = JSON.stringify({
                title: body.title || '김보형코치 토요일 주말레슨',
                body: body.body || '새로운 알림이 있습니다.',
                url: body.url || './'
            });

            const results = [];
            for (const [key, sub] of subscriptions.entries()) {
                try {
                    await webpush.sendNotification(sub, payload);
                    results.push({ key, ok: true });
                } catch (err) {
                    results.push({ key, ok: false, error: err.message });
                }
            }

            return {
                statusCode: 200,
                body: JSON.stringify({ ok: true, results })
            };
        }

        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid action' }) };
    } catch (err) {
        return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
    }
};