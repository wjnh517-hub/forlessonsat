// Netlify Scheduled Function
// 한국시간(KST) 매주 토요일 오전 8시~12시 매 정각 실행 후, 관리자가 설정한 시간과 일치할 때 발송
import { getStore } from '@netlify/blobs';

const STORE_NAME = 'push-subscriptions';
const SUBS_KEY = 'all-subs';
const CONFIG_KEY = 'auto-attendance-config';

export const config = {
    schedule: '0 23 * * 5,0 0-3 * * 6' // UTC 금 23시(KST 토 8시) ~ UTC 토 3시(KST 토 12시)
};

export default async () => {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    if (!publicKey || !privateKey) {
        console.log('VAPID keys missing.');
        return;
    }

    const store = getStore(STORE_NAME);
    const autoConfig = (await store.get(CONFIG_KEY, { type: 'json' })) || {
        enabled: true,
        hour: 11,
        title: '금주 레슨 출석 확인',
        body: '오늘 토요일 레슨 참석 여부를 앱에서 체크해 주세요!'
    };

    if (!autoConfig.enabled) {
        console.log('Auto attendance push is disabled.');
        return;
    }

    // 현재 한국 시간(KST) 시(hour) 계산
    const kstHour = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        hour12: false
    }).format(new Date()));

    if (kstHour !== Number(autoConfig.hour ?? 11)) {
        console.log(`Skipping: current KST hour ${kstHour} != configured hour ${autoConfig.hour}`);
        return;
    }

    const subscriptions = (await store.get(SUBS_KEY, { type: 'json' })) || {};
    const entries = Object.entries(subscriptions);
    if (entries.length === 0) return;

    const webpushModule = await import('web-push');
    const webpush = webpushModule.default || webpushModule;
    webpush.setVapidDetails('mailto:admin@example.com', publicKey, privateKey);

    const payload = JSON.stringify({
        title: autoConfig.title || '금주 레슨 출석 확인',
        body: autoConfig.body || '오늘 토요일 레슨 참석 여부를 앱에서 체크해 주세요!',
        url: './'
    });

    let hasRemovedExpired = false;
    for (const [key, sub] of entries) {
        try {
            await webpush.sendNotification(sub, payload);
        } catch (err) {
            if (err.statusCode === 410 || err.statusCode === 404) {
                delete subscriptions[key];
                hasRemovedExpired = true;
            }
        }
    }

    if (hasRemovedExpired) {
        await store.setJSON(SUBS_KEY, subscriptions);
    }
};