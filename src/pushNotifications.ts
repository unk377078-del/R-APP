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

function normalizePhone(value?: string | null): string {
  const digits = String(value || '').replace(/\D/g, '').replace(/^00/, '');
  if (digits.startsWith('20') && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

export async function registerExpoPushToken(token: string, platform: string, phone = ''): Promise<void> {
  if (!firestore || !auth?.currentUser) return;
  const trimmed = token.trim();
  if (!PUSH_TOKEN_RE.test(trimmed)) return;

  const user = auth.currentUser;
  const email = normalizeEmail(user.email);
  const normPhone = normalizePhone(phone);
  const tokenId = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');

  const payload: Record<string, unknown> = {
    token: trimmed,
    platform: platform || 'unknown',
    uid: user.uid,
    email,
    emails: email ? [email] : [],
    updatedAt: Date.now(),
  };
  if (normPhone) payload.phone = normPhone;

  await setDoc(doc(firestore, 'push_tokens', tokenId), payload, { merge: true });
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
      _displayInForeground: true,
    }));

    try {
      const response = await fetch(EXPO_PUSH_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });
      if (!response.ok) {
        console.warn('Expo push HTTP error:', response.status);
        continue;
      }
      const json = await response.json().catch(() => null);
      const tickets = Array.isArray(json?.data) ? json.data : json?.data ? [json.data] : [];
      if (tickets.length === 0) {
        sent += batch.length;
      } else {
        for (const ticket of tickets) {
          if (ticket?.status === 'ok') sent += 1;
          else if (ticket?.status === 'error') console.warn('Expo push ticket error:', ticket?.message, ticket?.details);
        }
      }
    } catch (error) {
      console.warn('Expo push send error:', error);
    }
  }
  return sent;
}

async function getTokensByUidOrEmail(uid: string, email = '', phone = ''): Promise<string[]> {
  if (!firestore) return [];
  const tokens = new Set<string>();

  if (uid) {
    const snap = await getDocs(query(collection(firestore, 'push_tokens'), where('uid', '==', uid)));
    snap.forEach((d) => {
      const tok = d.data()?.token;
      if (typeof tok === 'string') tokens.add(tok);
    });
  }

  const normalized = normalizeEmail(email);
  if (normalized) {
    const snap = await getDocs(query(collection(firestore, 'push_tokens'), where('emails', 'array-contains', normalized)));
    snap.forEach((d) => {
      const tok = d.data()?.token;
      if (typeof tok === 'string') tokens.add(tok);
    });
  }

  const normPhone = normalizePhone(phone);
  if (normPhone) {
    const snap = await getDocs(query(collection(firestore, 'push_tokens'), where('phone', '==', normPhone)));
    snap.forEach((d) => {
      const tok = d.data()?.token;
      if (typeof tok === 'string') tokens.add(tok);
    });
  }

  return Array.from(tokens);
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
  targetPhone = '',
): Promise<void> {
  const tokens = await getTokensByUidOrEmail(ownerUid, targetEmail, targetPhone);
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

export async function sendPromotionPushDirect(
  title: string,
  body: string,
  couponCode = '',
): Promise<{ totalTokens: number; sent: number }> {
  if (!firestore) return { totalTokens: 0, sent: 0 };
  const snap = await getDocs(collection(firestore, 'push_tokens'));
  const tokens: string[] = [];
  snap.forEach((d) => {
    const tok = d.data()?.token;
    if (typeof tok === 'string') tokens.push(tok);
  });
  if (tokens.length === 0) return { totalTokens: 0, sent: 0 };

  const sent = await sendExpoPushMessages(tokens, {
    title,
    body: couponCode ? `${body}\nكود الخصم: ${couponCode}` : body,
    channelId: 'promotions',
    data: { target: 'home', couponCode },
  });
  return { totalTokens: tokens.length, sent };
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
