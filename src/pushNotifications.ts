import { collection, doc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { ADMIN_EMAIL } from './adminAuth';
import { auth, firestore } from './firebase';

const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
const PUSH_TOKEN_RE = /^(Expo|Exponent)PushToken\[[^\]\s]+\]$/;

export interface ExpoPushPayload {
  title: string;
  body: string;
  channelId?: 'orders' | 'promotions';
  data?: Record<string, string>;
}

function normalizeEmail(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export async function registerExpoPushToken(token: string, platform: string): Promise<void> {
  if (!firestore || !auth?.currentUser) return;
  const trimmed = token.trim();
  if (!PUSH_TOKEN_RE.test(trimmed)) return;

  const user = auth.currentUser;
  const email = normalizeEmail(user.email);
  const tokenId = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');

  await setDoc(
    doc(firestore, 'push_tokens', tokenId),
    {
      token: trimmed,
      platform: platform || 'unknown',
      uid: user.uid,
      email,
      emails: email ? [email] : [],
      updatedAt: Date.now(),
    },
    { merge: true },
  );
}

export async function sendExpoPushMessages(tokens: string[], notification: ExpoPushPayload): Promise<number> {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter((t) => PUSH_TOKEN_RE.test(t))));
  if (uniqueTokens.length === 0) return 0;

  let sent = 0;
  for (let offset = 0; offset < uniqueTokens.length; offset += 100) {
    const batch = uniqueTokens.slice(offset, offset + 100);
    const messages = batch.map((to) => ({
      to,
      sound: 'default',
      priority: 'high',
      channelId: notification.channelId || 'orders',
      title: notification.title,
      body: notification.body,
      data: notification.data || {},
    }));

    try {
      const response = await fetch(EXPO_PUSH_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });
      if (response.ok) sent += batch.length;
    } catch (error) {
      console.warn('Expo push send error:', error);
    }
  }
  return sent;
}

async function getTokensByUidOrEmail(uid: string, email = ''): Promise<string[]> {
  if (!firestore) return [];
  const tokens: string[] = [];

  if (uid) {
    const snap = await getDocs(query(collection(firestore, 'push_tokens'), where('uid', '==', uid)));
    snap.forEach((d) => {
      const tok = d.data()?.token;
      if (typeof tok === 'string') tokens.push(tok);
    });
  }

  const normalized = normalizeEmail(email);
  if (tokens.length === 0 && normalized) {
    const snap = await getDocs(query(collection(firestore, 'push_tokens'), where('emails', 'array-contains', normalized)));
    snap.forEach((d) => {
      const tok = d.data()?.token;
      if (typeof tok === 'string') tokens.push(tok);
    });
  }

  return tokens;
}

async function getAdminTokens(): Promise<string[]> {
  if (!firestore) return [];
  const snap = await getDocs(query(collection(firestore, 'push_tokens'), where('emails', 'array-contains', ADMIN_EMAIL)));
  const tokens: string[] = [];
  snap.forEach((d) => {
    const tok = d.data()?.token;
    if (typeof tok === 'string') tokens.push(tok);
  });
  return tokens;
}

export async function notifyCustomerOrderStatusPush(
  ownerUid: string,
  orderId: string,
  status: string,
  targetEmail = '',
): Promise<void> {
  const tokens = await getTokensByUidOrEmail(ownerUid, targetEmail);
  if (tokens.length === 0) return;
  await sendExpoPushMessages(tokens, {
    title: `تحديث طلب طيور الرشيدي #${orderId}`,
    body: `تم تحديث حالة طلبك إلى: ${status}`,
    channelId: 'orders',
    data: { orderId, target: 'orders' },
  });
}

export async function notifyAdminNewOrderPush(orderId: string, customerName: string, total: number): Promise<void> {
  const tokens = await getAdminTokens();
  if (tokens.length === 0) return;
  await sendExpoPushMessages(tokens, {
    title: 'طلب جديد في طيور الرشيدي! 🍗',
    body: `طلب #${orderId} من ${customerName || 'عميل'} بمبلغ ${Math.round(Number(total) || 0)} ج.م`,
    channelId: 'orders',
    data: { orderId, target: 'orders' },
  });
}

export async function sendPromotionPushDirect(title: string, body: string, couponCode = ''): Promise<number> {
  if (!firestore) return 0;
  const snap = await getDocs(collection(firestore, 'push_tokens'));
  const tokens: string[] = [];
  snap.forEach((d) => {
    const tok = d.data()?.token;
    if (typeof tok === 'string') tokens.push(tok);
  });
  if (tokens.length === 0) return 0;

  return sendExpoPushMessages(tokens, {
    title,
    body: couponCode ? `${body}\nكود الخصم: ${couponCode}` : body,
    channelId: 'promotions',
    data: { target: 'home', couponCode },
  });
}

export async function notifyAdminOrderFeedbackIssuePush(orderId: string, rating: number, issueType: string): Promise<void> {
  const tokens = await getAdminTokens();
  if (tokens.length === 0) return;
  await sendExpoPushMessages(tokens, {
    title: `ملاحظة على طلب #${orderId}`,
    body: `تقييم ${rating}/5 — ${issueType}`,
    channelId: 'orders',
    data: { orderId, target: 'orders' },
  });
}

export async function notifyAdminOrderCancelledPush(orderId: string, customerName: string): Promise<void> {
  const tokens = await getAdminTokens();
  if (tokens.length === 0) return;
  await sendExpoPushMessages(tokens, {
    title: `تم إلغاء طلب #${orderId}`,
    body: `قام العميل ${customerName || ''} بإلغاء الطلب قبل بدء التجهيز.`.trim(),
    channelId: 'orders',
    data: { orderId, target: 'orders' },
  });
}
