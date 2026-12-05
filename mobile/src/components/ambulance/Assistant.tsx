// RN rebuild of team-tiramisu/frontend/src/components/ambulance/Assistant.tsx: the round launcher at the end of the
// action bar (AssistantButton) and the panel (AssistantPanel), here a full-screen sheet. Same starters, facts strip,
// follow-ups, "Explains, never decides" footer. Answers come from MedGemma on the phone first (useCrewAssistant).
import { BotMessageSquare, ChevronRight, Clock, Gauge, HeartPulse, Hospital, Megaphone, Mic, MicOff, Send, Square, TriangleAlert, X, type LucideIcon } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCrewAssistant, type CrewAssistant, type CrewTurn } from '../../assistant/useCrewAssistant'
import { useDictation } from '../../assistant/useDictation'
import type { Case, VitalSigns } from '../../shared/api/types'
import { useHospitalMap } from '../../shared/hooks/useHospitals'
import { useNow } from '../../shared/hooks/useNow'
import { fmtMinutes, fmtTime, toMs } from '../../shared/lib/format'
import { RADIUS, TOUCH, useFont, useTheme } from '../../theme/tokens'
import { Button } from '../../ui/Button'
import { Markdown } from '../../ui/Markdown'
import { Text } from '../../ui/Text'
import { answerLabel, ModelBadge } from '../ModelBadge'

/** The questions a crew asks first on scene, in that order. */
const STARTERS: { icon: LucideIcon; text: string }[] = [
  { icon: Clock, text: 'Is thrombolysis still possible?' },
  { icon: Hospital, text: 'Why this hospital?' },
  { icon: Megaphone, text: 'What should I tell the hospital?' },
  { icon: HeartPulse, text: 'Which blood pressure is too high for lysis?' },
]

/** The launcher's icon on its tile: the same mark heads the panel and every answer. */
function Mark({ size }: { size: 'sm' | 'md' }) {
  const { c } = useTheme()
  const s = size === 'md' ? 40 : 28
  return (
    <View style={{ width: s, height: s, borderRadius: size === 'md' ? 12 : 8, backgroundColor: c.accentBg, alignItems: 'center', justifyContent: 'center' }}>
      <BotMessageSquare size={size === 'md' ? 22 : 16} color={c.onAccent} />
    </View>
  )
}

/** The round button at the right end of the crew's action bar: opens the case assistant. */
export function AssistantButton({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isOpen ? 'Close the case assistant' : 'Open the case assistant'}
      accessibilityState={{ expanded: isOpen }}
      onPress={onToggle}
      style={({ pressed }) => ({ width: TOUCH.large, height: TOUCH.large, borderRadius: TOUCH.large / 2, backgroundColor: c.accentBg, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}
    >
      {isOpen ? <X size={26} color={c.onAccent} /> : <BotMessageSquare size={26} color={c.onAccent} />}
    </Pressable>
  )
}

/**
 * The crew's case assistant over the map and the case. It answers about this case and the stroke protocol, spoken or
 * typed, and explains the routing without deciding it. Key it by case id, so each patient starts a new conversation:
 * the conversation lives in this component, which stays mounted while the sheet is closed.
 */
export function AssistantPanel({ c, vitals, isOpen, onClose }: { c: Case; vitals: VitalSigns; isOpen: boolean; onClose: () => void }) {
  const a = useCrewAssistant(c.id, vitals)
  const { c: col } = useTheme()
  const insets = useSafeAreaInsets()
  const font = useFont('regular')
  const [draft, setDraft] = useState('')
  const dictation = useDictation((text, isFinal) => {
    setDraft(text)
    if (isFinal) {
      // A spoken question is sent as soon as it is final; the crew's hands stay on the patient.
      a.ask(text)
      setDraft('')
    }
  })
  const { abort } = dictation
  useEffect(() => {
    if (!isOpen) abort()
  }, [isOpen, abort])

  const scroll = useRef<ScrollViewInstance>(null)
  const last = a.turns.at(-1) as CrewTurn | undefined
  const followUps = !a.pending && !a.error && last?.role === 'assistant' ? (last.suggestions ?? []) : []
  const submit = () => {
    if (!draft.trim()) return
    a.ask(draft)
    setDraft('')
  }

  return (
    <Modal visible={isOpen} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, backgroundColor: col.surface, paddingTop: insets.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 }}>
          <Mark size="md" />
          <View style={{ flex: 1, gap: 2 }}>
            <Text type="large" weight="semibold" accessibilityRole="header">
              Case assistant
            </Text>
            <ModelBadge answeredBy={a.answeredBy} />
          </View>
          <Button variant="ghost" isIconOnly icon={X} label="Close the assistant" onPress={onClose} />
        </View>
        <CaseFacts c={c} vitals={vitals} />

        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 16, gap: 16, flexGrow: 1 }}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
          keyboardShouldPersistTaps="handled"
        >
          {a.turns.length === 0 && <Welcome onAsk={a.ask} />}
          {a.turns.map((t) =>
            t.role === 'user' ? (
              <View key={t.id} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: col.accentBg, borderRadius: 18, borderBottomRightRadius: 4, paddingHorizontal: 14, paddingVertical: 10 }}>
                <Text style={{ color: col.onAccent }}>{t.content}</Text>
              </View>
            ) : (
              <AssistantTurn key={t.id} t={t as CrewTurn} followUps={t === last ? followUps : []} onAsk={a.ask} />
            ),
          )}
          {a.pending && <Thinking a={a} />}
          {a.error && (
            <View style={{ alignItems: 'center', gap: 8 }} accessibilityRole="alert">
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TriangleAlert size={16} color={col.error} />
                <Text type="supporting">No answer: {a.error}</Text>
              </View>
              <Button size="sm" label="Try again" onPress={a.retry} />
            </View>
          )}
        </ScrollView>

        <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 + insets.bottom, gap: 6, borderTopWidth: 1, borderColor: col.border }}>
          {dictation.issue && (
            <Text type="supporting" align="center" style={{ color: col.onWarningMuted }}>
              {dictation.issue}
            </Text>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <TextInput
              accessibilityLabel="Question for the assistant"
              value={draft}
              onChangeText={setDraft}
              placeholder={dictation.isListening ? 'Listening…' : 'Ask about this case'}
              placeholderTextColor={col.textDisabled}
              multiline
              maxLength={1000}
              onSubmitEditing={submit}
              style={{
                flex: 1,
                minHeight: TOUCH.min,
                maxHeight: 120,
                borderWidth: 1,
                borderColor: col.borderStrong,
                borderRadius: 24,
                paddingHorizontal: 16,
                paddingVertical: 12,
                fontSize: 16,
                ...font,
                color: col.textPrimary,
                backgroundColor: col.surface,
              }}
            />
            <Button
              variant="secondary"
              isIconOnly
              icon={dictation.isListening ? MicOff : Mic}
              label={dictation.isListening ? 'Stop listening' : 'Speak your question'}
              onPress={() => (dictation.isListening ? dictation.stop() : void dictation.start())}
            />
            {a.pending ? (
              <Button variant="primary" isIconOnly icon={Square} label="Stop" onPress={a.stop} />
            ) : (
              <Button variant="primary" isIconOnly icon={Send} label="Send" isDisabled={!draft.trim()} onPress={submit} />
            )}
          </View>
          <Text type="supporting" color="secondary" align="center">
            Explains, never decides. Follow your protocol.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

function AssistantTurn({ t, followUps, onAsk }: { t: CrewTurn; followUps: string[]; onAsk: (q: string) => void }) {
  const by = t.by ? answerLabel(t.by) : null
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Mark size="sm" />
      <View style={{ flex: 1, gap: 6 }}>
        <Markdown>{t.content}</Markdown>
        <Text type="supporting" color="secondary">
          {fmtTime(t.at)}
          {by ? ` · ${by.text}` : ''}
        </Text>
        {t.by?.fallbackReason && (
          <Text type="supporting" color="secondary">
            {t.by.fallbackReason}
          </Text>
        )}
        {followUps.length > 0 && (
          <View accessibilityLabel="Suggested follow-up questions" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {followUps.map((q) => (
              <Button key={q} label={q} onPress={() => onAsk(q)} />
            ))}
          </View>
        )}
      </View>
    </View>
  )
}

/** What the answers rest on, read from the case and the phone, so the crew can check them. */
function CaseFacts({ c, vitals }: { c: Case; vitals: VitalSigns }) {
  const { c: col } = useTheme()
  const now = useNow(30_000)
  const hmap = useHospitalMap()
  const lkw = c.lkw_iso ? toMs(c.lkw_iso) : NaN
  // Where the crew is heading, as on the map: the pre-alerted hospital, else the current recommendation.
  const target = c.prealert_hospital_id ?? c.target_hospital_id ?? c.decision?.recommended_hospital_id
  const taken = Object.values(vitals).filter((v) => v !== undefined).length
  const facts: { icon: LucideIcon; label: string; value: string }[] = [
    { icon: Clock, label: 'Last known well', value: Number.isFinite(lkw) ? `${fmtMinutes((now - lkw) / 60000)} ago` : 'Unknown' },
    { icon: Gauge, label: 'RACE', value: c.race_score === null ? 'Not scored' : `${c.race_score} of 9` },
    { icon: Hospital, label: 'Hospital', value: target ? (hmap[target]?.name ?? target) : 'Not chosen yet' },
    { icon: HeartPulse, label: 'Vitals', value: taken ? `${taken} of 4 taken` : 'None yet' },
  ]
  return (
    <View accessibilityLabel="What the assistant knows" style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, borderTopWidth: 1, borderBottomWidth: 1, borderColor: col.border, backgroundColor: col.muted, paddingHorizontal: 16, paddingVertical: 10 }}>
      {facts.map((f) => (
        <View key={f.label} style={{ width: '50%', paddingRight: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <f.icon size={14} color={col.textSecondary} />
            <Text type="supporting" color="secondary">
              {f.label}
            </Text>
          </View>
          <Text type="supporting" weight="semibold" hasTabularNumbers maxLines={1}>
            {f.value}
          </Text>
        </View>
      ))}
    </View>
  )
}

function Welcome({ onAsk }: { onAsk: (q: string) => void }) {
  const { c } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      <Text weight="semibold">Ask about this patient</Text>
      {STARTERS.map((s) => (
        <Pressable
          key={s.text}
          accessibilityRole="button"
          onPress={() => onAsk(s.text)}
          style={({ pressed }) => ({
            minHeight: TOUCH.large,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            borderRadius: RADIUS.element,
            borderWidth: 1,
            borderColor: c.borderStrong,
            backgroundColor: pressed ? c.muted : c.surface,
            paddingHorizontal: 14,
          })}
        >
          <s.icon size={18} color={c.textSecondary} />
          <Text weight="medium" style={{ flex: 1 }}>
            {s.text}
          </Text>
          <ChevronRight size={18} color={c.textSecondary} />
        </Pressable>
      ))}
    </View>
  )
}

/** While the answer is on its way: which step it is at (facts, MedGemma on the phone, or the backend). */
function Thinking({ a }: { a: CrewAssistant }) {
  const text =
    a.phase === 'facts'
      ? 'Reading the case'
      : a.phase === 'device'
        ? `MedGemma is answering on this phone${a.tokens ? ` · ${a.tokens} tokens` : ''}`
        : a.phase === 'backend'
          ? 'Asking the backend'
          : 'Reading the case'
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }} accessibilityRole="progressbar" accessibilityLabel={text}>
      <Mark size="sm" />
      <Dots />
      <Text type="supporting" color="secondary">
        {text}
      </Text>
    </View>
  )
}

function Dots() {
  const { c } = useTheme()
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % 3), 400)
    return () => clearInterval(t)
  }, [])
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {[0, 1, 2].map((d) => (
        <View key={d} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.textSecondary, opacity: d === i ? 1 : 0.35 }} />
      ))}
    </View>
  )
}
