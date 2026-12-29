const crypto = require('node:crypto');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { HttpsError, onCall, onRequest } = require('firebase-functions/v2/https');
const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const logger = require('firebase-functions/logger');

initializeApp();
const db = getFirestore();
const adminEmail = 'unk377078@gmail.com';
const pushTokens = db.collection('push_tokens');

function normalizePushPhone(value) {
  const digits = String(value || '').replace(/\D/g, '').replace(/^00/, '');
  if (digits.startsWith('20') && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

async function sendExpoPush(tokenDocs, notification) {
  const uniqueTokens = new Map();
  for (const tokenDoc of tokenDocs) {
    const token = tokenDoc.data().token;
    if (typeof token === 'string' && token) uniqueTokens.set(tokenDoc.id, { id: tokenDoc.id, token });
  }
  const devices = Array.from(uniqueTokens.values());

  for (let offset = 0; offset < devices.length; offset += 100) {
    const batch = devices.slice(offset, offset + 100);
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(batch.map(({ token }) => ({
        to: token,
        title: notification.title,
        body: notification.body,
        sound: 'default',
        priority: 'high',
        channelId: notification.channelId,
        data: notification.data || {},
      }))),
    });
    const responseBody = await response.json();
    if (!response.ok) {
      logger.error('Expo Push API request failed', { status: response.status, response: responseBody });
      throw new Error(`Expo Push API returned HTTP ${response.status}`);
    }

    const tickets = Array.isArray(responseBody.data) ? responseBody.data : [];
    for (let index = 0; index < tickets.length; index += 1) {
      const ticket = tickets[index];
      if (ticket.status !== 'error') continue;
      logger.warn('Expo push ticket failed', { tokenId: batch[index]?.id, message: ticket.message });
      if (ticket.details?.error === 'DeviceNotRegistered' && batch[index]) {
        await pushTokens.doc(batch[index].id).delete();
      }
    }
  }
}

exports.registerPushToken = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'سجّل الدخول أولاً.');
  const token = typeof request.data?.token === 'string' ? request.data.token.trim() : '';
  if (!/^(Expo|Exponent)PushToken\[[^\]\s]+\]$/.test(token)) {
    throw new HttpsError('invalid-argument', 'رمز الإشعارات غير صالح.');
  }

  const uid = request.auth.uid;
  const profileSnapshot = await db.collection('users').doc(uid).get();
  const profile = profileSnapshot.data() || {};
  const emails = [...new Set([
    request.auth.token.email,
    profile.email,
    profile.personalEmail,
  ].filter((email) => typeof email === 'string' && email.trim()).map((email) => email.trim().toLowerCase()))];
  const tokenId = crypto.createHash('sha256').update(token).digest('hex');
  await pushTokens.doc(tokenId).set({
    token,
    uid,
    emails,
    phone: normalizePushPhone(profile.phone || profile.identifier || ''),
    platform: ['android', 'ios'].includes(request.data?.platform) ? request.data.platform : 'unknown',
    updatedAt: Date.now(),
  }, { merge: true });

  return { registered: true };
});

exports.sendOrderStatusPush = onDocumentUpdated({
  document: 'orders/{orderId}',
  region: 'us-central1',
}, async (event) => {
  const before = event.data?.before.data();
  const order = event.data?.after.data();
  if (!before || !order || before.status === order.status || !order.ownerUid) return;

  const orderId = String(order.orderNumber || order.displayId || event.params.orderId);
  const snapshot = await pushTokens.where('uid', '==', order.ownerUid).get();
  await sendExpoPush(snapshot.docs, {
    title: `تحديث طلب طيور الرشيدي #${orderId}`,
    body: `تم تحديث حالة طلبك إلى: ${order.status}`,
    channelId: 'orders',
    data: { orderId, target: 'orders' },
  });
});

exports.sendAdminNewOrderPush = onDocumentCreated({
  document: 'orders/{orderId}',
  region: 'us-central1',
}, async (event) => {
  const order = event.data?.data();
  if (!order) return;
  const orderId = String(order.orderNumber || order.displayId || event.params.orderId);
  const snapshot = await pushTokens.where('emails', 'array-contains', adminEmail).get();
  await sendExpoPush(snapshot.docs, {
    title: 'طلب جديد في طيور الرشيدي! 🍗',
    body: `طلب #${orderId} من ${order.customerName || 'عميل'} بمبلغ ${Math.round(Number(order.total) || 0)} ج.م`,
    channelId: 'orders',
    data: { orderId, target: 'orders' },
  });
});

exports.sendPromotionPush = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'سجّل الدخول أولاً.');
  if (String(request.auth.token.email || '').toLowerCase() !== adminEmail) {
    throw new HttpsError('permission-denied', 'هذه العملية متاحة لإدارة المتجر فقط.');
  }
  const title = typeof request.data?.title === 'string' ? request.data.title.trim() : '';
  const body = typeof request.data?.message === 'string' ? request.data.message.trim() : '';
  const couponCode = typeof request.data?.couponCode === 'string' ? request.data.couponCode.trim() : '';
  if (!title || !body) throw new HttpsError('invalid-argument', 'عنوان ومحتوى الإشعار مطلوبان.');

  const snapshot = await pushTokens.get();
  await sendExpoPush(snapshot.docs, {
    title,
    body: couponCode ? `${body}\nكود الخصم: ${couponCode}` : body,
    channelId: 'promotions',
    data: { target: 'home', couponCode },
  });
  return { sent: snapshot.size };
});

exports.submitOrderFeedback = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'سجّل الدخول أولاً.');

  const orderId = typeof request.data?.orderId === 'string' ? request.data.orderId.trim() : '';
  const rating = request.data?.rating;
  const comment = typeof request.data?.comment === 'string' ? request.data.comment.trim() : '';
  const issueType = typeof request.data?.issueType === 'string' ? request.data.issueType.trim() : '';
  const allowedIssues = new Set(['', 'product_quality', 'missing_items', 'delivery_delay', 'other']);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) {
    throw new HttpsError('invalid-argument', 'رقم الطلب غير صالح.');
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpsError('invalid-argument', 'اختر تقييماً من نجمة إلى خمس نجوم.');
  }
  if (typeof request.data?.comment !== 'string' || comment.length > 500 || !allowedIssues.has(issueType)) {
    throw new HttpsError('invalid-argument', 'تفاصيل التقييم غير صالحة.');
  }

  const orderRef = db.collection('orders').doc(orderId);
  const feedbackRef = db.collection('order_feedback').doc(orderId);
  const createdAt = Date.now();
  let orderNumber = orderId;
  await db.runTransaction(async (transaction) => {
    const orderSnapshot = await transaction.get(orderRef);
    const feedbackSnapshot = await transaction.get(feedbackRef);
    if (!orderSnapshot.exists) throw new HttpsError('not-found', 'الطلب غير موجود.');
    const order = orderSnapshot.data() || {};
    if (order.ownerUid !== request.auth.uid) {
      throw new HttpsError('permission-denied', 'لا يمكنك تقييم هذا الطلب.');
    }
    if (!/تم التسليم|مكتمل/.test(String(order.status || ''))) {
      throw new HttpsError('failed-precondition', 'يمكن تقييم الطلب بعد استلامه فقط.');
    }
    if (feedbackSnapshot.exists || order.feedbackSubmittedAt) {
      throw new HttpsError('already-exists', 'تم إرسال تقييم لهذا الطلب من قبل.');
    }

    orderNumber = String(order.orderNumber || order.displayId || orderId);
    const feedback = {
      orderId,
      orderNumber,
      ownerUid: request.auth.uid,
      rating,
      comment,
      issueType,
      createdAt,
    };
    transaction.create(feedbackRef, feedback);
    transaction.update(orderRef, {
      feedbackSubmittedAt: createdAt,
      feedbackRating: rating,
      feedbackIssueType: issueType,
      feedbackComment: comment,
    });
  });

  if (issueType) {
    try {
      const adminDevices = await pushTokens.where('emails', 'array-contains', adminEmail).get();
      if (adminDevices.empty) {
        logger.warn('Customer reported an order issue, but no admin push devices are registered.', { orderId });
      } else {
        await sendExpoPush(adminDevices.docs, {
          title: `بلاغ عن مشكلة في الطلب #${orderNumber}`,
          body: 'راجع تقييم الطلب في سجل الطلبات داخل لوحة الإدارة.',
          channelId: 'orders',
          data: { orderId, target: 'orders' },
        });
      }
    } catch (error) {
      logger.error('Could not send admin push for order feedback.', { orderId, error });
    }
  }

  return { submitted: true };
});

exports.deleteOwnAccount = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'سجّل الدخول أولاً.');
  if ((request.auth.token.email || '').toLowerCase() === adminEmail) {
    throw new HttpsError('permission-denied', 'لا يمكن حذف حساب إدارة المتجر بهذه الطريقة.');
  }

  const uid = request.auth.uid;
  const userCollection = db.collection('users');
  const email = String(request.auth.token.email || '').toLowerCase();
  const [authUidUsers, emailUsers, ownedPushTokens] = await Promise.all([
    userCollection.where('authUid', '==', uid).get(),
    email ? userCollection.where('email', '==', email).get() : Promise.resolve({ docs: [] }),
    pushTokens.where('uid', '==', uid).get(),
  ]);
  const [ownedOrders, ownedNotifications, targetedPromotions, ownedFeedback] = await Promise.all([
    db.collection('orders').where('ownerUid', '==', uid).get(),
    db.collection('notifications').where('ownerUid', '==', uid).get(),
    db.collection('promotional_broadcasts').where('eligibleCustomerIds', 'array-contains', uid).get(),
    db.collection('order_feedback').where('ownerUid', '==', uid).get(),
  ]);
  const orderDocs = ownedOrders.docs;
  for (let offset = 0; offset < orderDocs.length; offset += 400) {
    const batch = db.batch();
    for (const order of orderDocs.slice(offset, offset + 400)) {
      batch.update(order.ref, {
        ownerUid: FieldValue.delete(),
        customerDocumentId: '',
        customerName: 'عميل محذوف',
        customerPhone: FieldValue.delete(),
        customerEmail: FieldValue.delete(),
        area: FieldValue.delete(),
        street: FieldValue.delete(),
        buildingInfo: FieldValue.delete(),
        formattedAddress: FieldValue.delete(),
        latitude: FieldValue.delete(),
        longitude: FieldValue.delete(),
        generalNotes: FieldValue.delete(),
        feedbackSubmittedAt: FieldValue.delete(),
        feedbackRating: FieldValue.delete(),
        feedbackIssueType: FieldValue.delete(),
        feedbackComment: FieldValue.delete(),
        updatedAt: Date.now(),
      });
    }
    await batch.commit();
  }

  await db.collection('user_app_state').doc(uid).delete();
  const userDocs = new Map([...authUidUsers.docs, ...emailUsers.docs].map((item) => [item.ref.path, item.ref]));
  for (const userRef of userDocs.values()) await userRef.delete();
  for (let offset = 0; offset < ownedNotifications.docs.length; offset += 400) {
    const batch = db.batch();
    for (const notice of ownedNotifications.docs.slice(offset, offset + 400)) batch.delete(notice.ref);
    await batch.commit();
  }
  for (let offset = 0; offset < ownedPushTokens.docs.length; offset += 400) {
    const batch = db.batch();
    for (const token of ownedPushTokens.docs.slice(offset, offset + 400)) batch.delete(token.ref);
    await batch.commit();
  }
  for (let offset = 0; offset < ownedFeedback.docs.length; offset += 400) {
    const batch = db.batch();
    for (const feedback of ownedFeedback.docs.slice(offset, offset + 400)) batch.delete(feedback.ref);
    await batch.commit();
  }
  for (const promotion of targetedPromotions.docs) {
    const remaining = (promotion.data().eligibleCustomerIds || []).filter((customerId) => customerId !== uid);
    await promotion.ref.update({ eligibleCustomerIds: remaining });
  }
  await getAuth().deleteUser(uid);
  return { success: true };
});

exports.requestAccountDeletion = onRequest({
  region: 'us-central1',
  cors: true,
  invoker: 'public',
}, async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'استخدم POST لإرسال طلب الحذف.' });
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'أدخل بريدًا إلكترونيًا صحيحًا.' });
  }
  const id = crypto.createHash('sha256').update(email).digest('hex');
  const ref = db.collection('account_deletion_requests').doc(id);
  const previous = await ref.get();
  if (!previous.exists || Date.now() - Number(previous.data().requestedAt || 0) > 24 * 60 * 60 * 1000) {
    await ref.set({ email, requestedAt: Date.now(), status: 'pending', source: 'web' }, { merge: true });
  }
  return res.status(202).json({ message: 'وصل طلبك. سيتواصل معك فريق المتجر للتحقق وإتمام حذف الحساب.' });
});
