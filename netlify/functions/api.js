import { getStore } from '@netlify/blobs';

export default async (req, context) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (req.method === 'OPTIONS') {
    return new Response('', { status: 200, headers });
  }

  try {
    // 'lesson-db'라는 이름의 Netlify 데이터베이스 공간 연결
    const store = getStore('lesson-db');

    // 1. 데이터 불러오기 (웹사이트 접속 시)
    if (req.method === 'GET') {
      const data = await store.get('appState', { type: 'json' });
      return new Response(JSON.stringify(data || null), { status: 200, headers });
    }

    // 2. 데이터 저장하기 (관리자/회원이 수정할 때마다)
    if (req.method === 'POST') {
      const body = await req.json();
      
      // 주의: 로그인 상태(currentUser)까지 DB에 덮어쓰면 다른 사람도 로그인되므로 제외하고 저장
      const dataToSave = { ...body, currentUser: null };
      
      await store.setJSON('appState', dataToSave);
      return new Response(JSON.stringify({ success: true }), { status: 200, headers });
    }

    return new Response('Method Not Allowed', { status: 405, headers });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500, headers });
  }
};