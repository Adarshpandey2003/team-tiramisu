// Astryx form controls: <NumberInput>, <TextField>, <Switch>. Labels above, status message below.
import { X } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { Pressable, Switch as RNSwitch, TextInput, View, type KeyboardTypeOptions } from 'react-native'
import { RADIUS, TOUCH, useFont, useTheme } from '../theme/tokens'
import { Text } from './Text'

export type FieldStatus = { type: 'error' | 'warning'; message?: string } | undefined

function StatusLine({ status }: { status: FieldStatus }) {
  const { c } = useTheme()
  if (!status?.message) return null
  return (
    <Text type="supporting" weight="medium" style={{ color: status.type === 'error' ? c.textError : c.onWarningMuted }}>
      {status.type === 'error' ? '⚠ ' : '△ '}
      {status.message}
    </Text>
  )
}

function useFieldColors(status: FieldStatus) {
  const { c } = useTheme()
  return {
    c,
    border: status?.type === 'error' ? c.error : status?.type === 'warning' ? c.onWarningMuted : c.borderStrong,
  }
}

export interface TextFieldProps {
  label: string
  value: string
  onChange: (text: string) => void
  placeholder?: string
  description?: string
  status?: FieldStatus
  keyboardType?: KeyboardTypeOptions
  secureTextEntry?: boolean
  autoCapitalize?: 'none' | 'sentences'
  onSubmit?: () => void
}

export function TextField({ label, value, onChange, placeholder, description, status, keyboardType, secureTextEntry, autoCapitalize = 'none', onSubmit }: TextFieldProps) {
  const { c, border } = useFieldColors(status)
  const font = useFont('regular')
  return (
    <View style={{ gap: 6 }}>
      <Text type="label" color="secondary">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.textDisabled}
        keyboardType={keyboardType}
        secureTextEntry={secureTextEntry}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        onSubmitEditing={onSubmit}
        style={{
          minHeight: TOUCH.min,
          borderWidth: 1,
          borderColor: border,
          borderRadius: RADIUS.element,
          paddingHorizontal: 14,
          fontSize: 17,
          ...font,
          color: c.textPrimary,
          backgroundColor: c.surface,
        }}
      />
      {description ? (
        <Text type="supporting" color="secondary">
          {description}
        </Text>
      ) : null}
      <StatusLine status={status} />
    </View>
  )
}

/** Integer input with units; clearing reports `null` (as the web NumberInput does). */
export function NumberInput({
  label,
  units,
  value,
  onChange,
  min,
  max,
  status,
}: {
  label: string
  units?: string
  value: number | undefined
  onChange: (n: number | null) => void
  min?: number
  max?: number
  status?: FieldStatus
}) {
  const { c, border } = useFieldColors(status)
  const font = useFont('semibold')
  const [text, setText] = useState(value === undefined ? '' : String(value))
  // Follow outside changes (another screen edited the same vitals) without fighting the typing.
  useEffect(() => {
    setText((t) => (Number(t) === value || (t === '' && value === undefined) ? t : value === undefined ? '' : String(value)))
  }, [value])
  const commit = (t: string) => {
    const digits = t.replace(/[^\d]/g, '')
    setText(digits)
    if (!digits) return onChange(null)
    const n = Number(digits)
    onChange(Number.isFinite(n) ? n : null)
  }
  const out = value !== undefined && ((min !== undefined && value < min) || (max !== undefined && value > max))
  return (
    <View style={{ gap: 6, flex: 1, minWidth: 140 }}>
      <Text type="label" color="secondary">
        {label}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: TOUCH.large,
          borderWidth: 1,
          borderColor: out ? c.error : border,
          borderRadius: RADIUS.element,
          paddingLeft: 14,
          backgroundColor: c.surface,
        }}
      >
        <TextInput
          accessibilityLabel={`${label}${units ? ` in ${units}` : ''}`}
          value={text}
          onChangeText={commit}
          keyboardType="number-pad"
          inputMode="numeric"
          maxLength={4}
          placeholder="–"
          placeholderTextColor={c.textDisabled}
          style={{ flex: 1, fontSize: 22, ...font, color: c.textPrimary, fontVariant: ['tabular-nums'], paddingVertical: 8 }}
        />
        {units ? (
          <Text color="secondary" style={{ marginRight: 8 }}>
            {units}
          </Text>
        ) : null}
        {text ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label}`} onPress={() => commit('')} hitSlop={8} style={{ padding: 12 }}>
            <X size={18} color={c.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      {out ? <StatusLine status={{ type: 'error', message: `Between ${min} and ${max}` }} /> : <StatusLine status={status} />}
    </View>
  )
}

export function Switch({ label, description, value, onChange, isDisabled }: { label: string; description?: string; value: boolean; onChange: (on: boolean) => void; isDisabled?: boolean }) {
  const { c } = useTheme()
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: !!isDisabled }}
      accessibilityLabel={label}
      disabled={isDisabled}
      onPress={() => onChange(!value)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH.min, opacity: isDisabled ? 0.5 : 1 }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="medium">{label}</Text>
        {description ? (
          <Text type="supporting" color="secondary">
            {description}
          </Text>
        ) : null}
      </View>
      <RNSwitch value={value} onValueChange={onChange} disabled={isDisabled} trackColor={{ true: c.accentBg, false: c.borderStrong }} thumbColor={value ? c.onAccent : c.surface} />
    </Pressable>
  )
}
