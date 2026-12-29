import React, { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Order } from './models';
import { C, s } from './theme';
import { Button, Txt } from './ui';

type IssueType = '' | 'product_quality' | 'missing_items' | 'delivery_delay' | 'other';
type Feedback = { rating: number; comment: string; issueType: IssueType };

const issueOptions: { value: Exclude<IssueType, ''>; label: string }[] = [
  { value: 'product_quality', label: 'جودة المنتج' },
  { value: 'missing_items', label: 'طلب ناقص' },
  { value: 'delivery_delay', label: 'التوصيل' },
  { value: 'other', label: 'أخرى' },
];

export function OrderFeedbackScreen({
  order,
  onSubmit,
  onLater,
}: {
  order: Order;
  onSubmit: (feedback: Feedback) => Promise<void>;
  onLater: () => void;
}) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [issueType, setIssueType] = useState<IssueType>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!rating || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit({ rating, comment: comment.trim(), issueType });
    } catch {
      setError('تعذر إرسال تقييمك الآن. تحقق من اتصال الإنترنت وحاول مرة أخرى.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={[s.scroll, { paddingBottom: 28 }]}>
      <View style={[s.card, { alignItems: 'center', padding: 20 }]}>
        <View style={{ width: 52, height: 52, borderRadius: 18, backgroundColor: 'rgba(153,27,27,0.10)', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
          <Ionicons name="chatbox-ellipses-outline" size={27} color="#991B1B" />
        </View>
        <Txt style={{ fontSize: 18, fontWeight: '900', color: C.navy }}>كيف كانت تجربتك؟</Txt>
        <Txt style={{ fontSize: 12, color: C.muted, marginTop: 5 }}>تقييمك للطلب #{order.id} يساعدنا على تحسين الخدمة</Txt>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 18 }}>
          {[1, 2, 3, 4, 5].map((value) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityLabel={`${value} من 5 نجوم`}
              accessibilityState={{ selected: rating === value }}
              onPress={() => setRating(value)}
              style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name={value <= rating ? 'star' : 'star-outline'} size={34} color={value <= rating ? '#D97706' : C.muted} />
            </Pressable>
          ))}
        </View>
        <Txt style={{ marginTop: 4, color: C.muted, fontSize: 12 }}>اختر تقييمك من نجمة إلى خمس نجوم</Txt>
      </View>

      <View style={s.card}>
        <Txt style={{ fontWeight: '900', color: C.navy, marginBottom: 10 }}>هل واجهت مشكلة؟ (اختياري)</Txt>
        <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
          {issueOptions.map((option) => {
            const selected = issueType === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setIssueType(selected ? '' : option.value)}
                style={{ minHeight: 42, borderRadius: 14, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: selected ? '#991B1B' : C.surfaceAlt, borderWidth: 1, borderColor: selected ? '#991B1B' : C.border }}
              >
                <Txt style={{ color: selected ? '#FFFFFF' : C.ink, fontSize: 12, fontWeight: '700' }}>{option.label}</Txt>
              </Pressable>
            );
          })}
        </View>
        <Txt style={{ fontWeight: '700', color: C.navy, marginTop: 16, marginBottom: 6 }}>ملاحظة (اختياري)</Txt>
        <TextInput
          value={comment}
          onChangeText={setComment}
          maxLength={500}
          multiline
          placeholder="شاركنا أي تفاصيل تساعدنا..."
          placeholderTextColor={C.muted}
          accessibilityLabel="ملاحظة عن الطلب"
          style={[s.input, { minHeight: 90, textAlignVertical: 'top', paddingTop: 12 }]}
        />
        {!!error && <Txt style={{ color: C.red, fontSize: 12, marginTop: 8 }}>{error}</Txt>}
      </View>

      <Button title={busy ? 'جارٍ إرسال التقييم...' : 'إرسال التقييم'} disabled={busy || rating === 0} onPress={submit} />
      <Button title="لاحقاً" secondary disabled={busy} onPress={onLater} style={{ marginTop: 8 }} />
    </ScrollView>
  );
}
