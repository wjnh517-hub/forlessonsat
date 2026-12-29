// Netlify Scheduled Function
// 한국시간(KST) 매주 토요일 오전 8시~12시 30분(30분 간격) 실행 후, 관리자가 설정한 시간과 일치할 때 발송
import { getStore } from '@netlify/blobs';

const STORE_NAME = 'push-subscriptions';
const SUBS_KEY = 'all-subs';
const CONFIG_KEY = 'auto-attendance-config';

// Netlify 크론은 1개 표현식만 안정적으로 동작하므로, 30분마다 실행 후 내부에서 KST 요일/시간을 정확히 체크합니다.
export const config = {
    schedule: '*/30 * * * *'
};

export default async () => {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    if (!publicKey || !privateKey) {
        console.log('VAPID keys missing.');
        return;
    }

    const now = new Date();
    // 한국 시간(KST) 기준 요일, 시, 분, 날짜(YYYY-MM-DD) 계산
    const kstParts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Seoul',
        weekday: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(now).reduce((acc, p) => {
        acc[p.type] = p.value;
        return acc;
    }, {});

    // 매주 토요일(Sat)에만 동작하도록 이중 검증 (매일 발송되는 버그 원천 차단)
    if (kstParts.weekday !== 'Sat') {
        return;
    }

    const store = getStore(STORE_NAME);
    const autoConfig = (await store.get(CONFIG_KEY, { type: 'json' })) || {
        enabled: true,
        hour: 11,
        minute: 0,
        offDayAction: 'skip', // 'skip' (안 보냄) | 'notify_off' (휴강 안내 발송)
        title: '금주 레슨 출석 확인',
        body: '오늘 토요일 레슨 참석 여부를 앱에서 체크해 주세요!'
    };

    if (!autoConfig.enabled) {
        console.log('Auto attendance push is disabled.');
        return;
    }

    const currentHour = Number(kstParts.hour);
    const currentMin = Number(kstParts.minute) < 30 ? 0 : 30;
    const targetHour = Number(autoConfig.hour ?? 11);
    const targetMin = Number(autoConfig.minute ?? 0);

    if (currentHour !== targetHour || currentMin !== targetMin) {
        return;
    }

    // 오늘 날짜(YYYY-MM-DD) 기준 휴강일 여부 확인
    const todayStr = `${kstParts.year}-${kstParts.month}-${kstParts.day}`;
    const ymKey = `${kstParts.year}-${kstParts.month}`;
    let isOffDay = false;
    try {
        const appStore = getStore('lesson-app-data');
        const appData = await appStore.get('state', { type: 'json' });
        if (appData && appData.monthlySchedule && appData.monthlySchedule[ymKey]) {
            const dates = appData.monthlySchedule[ymKey].dates || {};
            if (dates[todayStr] === 'off') isOffDay = true;
        }
    } catch (e) {
        console.log('Schedule check skipped:', e.message);
    }

    let pushTitle = autoConfig.title || '금주 레슨 출석 확인';
    let pushBody = autoConfig.body || '오늘 토요일 레슨 참석 여부를 앱에서 체크해 주세요!';

    if (isOffDay) {
        if ((autoConfig.offDayAction || 'skip') === 'skip') {
            console.log(`Today (${todayStr}) is an off day. Skipping push.`);
            return;
        }
        pushTitle = '금주 레슨 휴강 안내';
        pushBody = `오늘(${kstParts.month}월 ${kstParts.day}일)은 휴강일입니다. 일정에 착오 없으시길 바랍니다.`;
    }

    const subscriptions = (await store.get(SUBS_KEY, { type: 'json' })) || {};
    const entries = Object.entries(subscriptions);
    if (entries.length === 0) return;

    const webpushModule = await import('web-push');
    const webpush = webpushModule.default || webpushModule;
    webpush.setVapidDetails('mailto:admin@example.com', publicKey, privateKey);

    const payload = JSON.stringify({
        title: pushTitle,
        body: pushBody,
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
