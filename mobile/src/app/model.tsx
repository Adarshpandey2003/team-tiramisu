// Model manager: get MedGemma 4B onto the phone (download on Wi-Fi, or adb push), load / unload it, tune it.
import { Cpu, Download, Pause, Play, RefreshCw, Trash2, Upload, X, Zap } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MODEL_VARIANTS, downloadUrl, fmtBytes } from '../llm/catalog'
import { useLlm } from '../llm/LlmProvider'
import { ADB_PUSH_DIR, APP_PACKAGE, modelsDir } from '../llm/modelFiles'
import { useSettings } from '../settings/SettingsProvider'
import { RADIUS, TOUCH, useTheme } from '../theme/tokens'
import { Badge } from '../ui/Badge'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Switch, TextField } from '../ui/Form'
import { ProgressBar } from '../ui/Misc'
import { Pane } from '../ui/Pane'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Text } from '../ui/Text'

export default function ModelScreen() {
  const { c } = useTheme()
  const insets = useSafeAreaInsets()
  const llm = useLlm()
  const s = useSettings()
  const [token, setToken] = useState(s.hfToken)
  const busy = llm.status === 'downloading' || llm.status === 'loading'
  const loaded = llm.status === 'ready'
  const pct = llm.download && llm.download.total > 0 ? llm.download.written / llm.download.total : 0

  if (!llm.supported) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: c.body }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Banner
          status="warning"
          title={llm.isExpoGo ? 'Running in Expo Go' : 'llama.rn is not in this build'}
          description="MedGemma runs on the phone only in the development build (llama.cpp is native code). Until then the case assistant answers from the backend: the laptop's LLM, or its fixed rules."
        />
        <Text color="secondary">Build it with `eas build -p android --profile development` or `npx expo run:android` (see the README), then start Metro with `npx expo start --dev-client`.</Text>
      </ScrollView>
    )
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.body }} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
      <Pane title="Model">
        <Text color="secondary">
          MedGemma 4B instruct (Google, Health AI Developer Foundations terms) runs on this phone with llama.cpp. It only phrases the facts the backend computed; it never
          decides. Nothing you ask is stored.
        </Text>
        <View style={{ gap: 8 }}>
          {MODEL_VARIANTS.map((v) => {
            const on = v.id === llm.variant.id
            return (
              <Pressable
                key={v.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on, disabled: busy || loaded }}
                disabled={busy || loaded}
                onPress={() => s.setLlm({ variantId: v.id })}
                style={{
                  minHeight: TOUCH.large,
                  padding: 12,
                  gap: 2,
                  borderRadius: RADIUS.element,
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? c.accentBg : c.borderStrong,
                  backgroundColor: c.surface,
                  opacity: (busy || loaded) && !on ? 0.5 : 1,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <Text weight="semibold">{v.label}</Text>
                  <Text color="secondary" hasTabularNumbers>
                    {fmtBytes(v.bytes)}
                  </Text>
                </View>
                <Text type="supporting" color="secondary">
                  {v.description}
                </Text>
                <Text type="code" color="secondary" maxLines={1}>
                  {v.repo}/{v.file}
                </Text>
              </Pressable>
            )
          })}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text weight="semibold" style={{ flex: 1 }}>
            {llm.model ? `${llm.model.name} · ${fmtBytes(llm.model.bytes)} · ${llm.model.where === 'adb' ? 'pushed with adb' : 'downloaded'}` : 'Not on this phone yet'}
          </Text>
          <Badge
            variant={loaded ? 'success' : llm.status === 'error' ? 'error' : 'neutral'}
            label={{ unsupported: 'Unsupported', checking: 'Checking', absent: 'Not downloaded', downloading: 'Downloading', paused: 'Paused', downloaded: 'Ready to load', loading: 'Loading', ready: 'Loaded', error: 'Error' }[llm.status]}
          />
        </View>

        {llm.error && <Banner status="error" title={llm.error} />}

        {(llm.status === 'downloading' || llm.status === 'paused') && llm.download && (
          <View style={{ gap: 6 }}>
            <ProgressBar value={pct} label="Download progress" />
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {fmtBytes(llm.download.written)} of {fmtBytes(llm.download.total)} ({Math.floor(pct * 100)} %). Keep the app open on Wi-Fi; the screen stays on.
            </Text>
          </View>
        )}

        <View style={{ gap: 8 }}>
          {llm.status === 'absent' && <Button variant="primary" size="lg" width="100%" icon={Download} label={`Download ${fmtBytes(llm.variant.bytes)} (Wi-Fi)`} onPress={llm.startDownload} />}
          {llm.status === 'downloading' && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button size="lg" icon={Pause} label="Pause" onPress={llm.pauseDownload} style={{ flex: 1 }} />
              <Button size="lg" icon={X} label="Cancel" onPress={llm.cancelDownload} style={{ flex: 1 }} />
            </View>
          )}
          {llm.status === 'paused' && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button variant="primary" size="lg" icon={Play} label="Resume" onPress={llm.resumeDownload} style={{ flex: 1 }} />
              <Button size="lg" icon={X} label="Cancel" onPress={llm.cancelDownload} style={{ flex: 1 }} />
            </View>
          )}
          {(llm.status === 'downloaded' || llm.status === 'error' || llm.status === 'loading') && llm.model && (
            <Button variant="primary" size="lg" width="100%" icon={Cpu} label={llm.status === 'loading' ? `Loading… ${Math.round(llm.loadProgress)} %` : 'Load into memory'} isLoading={llm.status === 'loading'} onPress={() => void llm.load()} />
          )}
          {loaded && <Button size="lg" width="100%" icon={Upload} label="Unload (free the memory)" onPress={() => void llm.unload()} />}
          {llm.model && !busy && <Button variant="ghost" size="md" icon={Trash2} label="Delete the model file" onPress={llm.removeModel} />}
          {!busy && !loaded && <Button variant="ghost" size="md" icon={RefreshCw} label="Look for the model again (after adb push)" onPress={llm.refresh} />}
        </View>

        {llm.info && (
          <View style={{ backgroundColor: c.muted, borderRadius: RADIUS.element, padding: 12, gap: 4 }}>
            <Text weight="semibold">Loaded in {(llm.info.loadMs / 1000).toFixed(1)} s</Text>
            <Text type="supporting" color="secondary">
              {llm.info.desc} · context {llm.info.nCtx} · {llm.info.nThreads} threads ·{' '}
              {llm.info.gpu ? `GPU (${llm.info.gpuLayers} layers)` : `CPU${llm.info.gpuLayers > 0 && llm.info.reasonNoGPU ? ` (no GPU: ${llm.info.reasonNoGPU})` : ''}`}
            </Text>
          </View>
        )}
      </Pane>

      <Pane title="Performance">
        <Text color="secondary">Changes apply the next time the model is loaded.</Text>
        <View style={{ gap: 6 }}>
          <Text type="label" color="secondary">
            Context window (tokens)
          </Text>
          <SegmentedControl
            label="Context window"
            isDisabled={loaded}
            value={String(s.llm.nCtx)}
            onChange={(v) => s.setLlm({ nCtx: Number(v) })}
            items={[
              { value: '2048', label: '2048' },
              { value: '3072', label: '3072' },
              { value: '4096', label: '4096' },
            ]}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text type="label" color="secondary">
            CPU threads
          </Text>
          <SegmentedControl
            label="CPU threads"
            isDisabled={loaded}
            value={String(s.llm.nThreads)}
            onChange={(v) => s.setLlm({ nThreads: Number(v) })}
            items={[
              { value: '4', label: '4' },
              { value: '6', label: '6' },
              { value: '8', label: '8' },
            ]}
          />
        </View>
        <Switch
          label="Try the GPU (Adreno, OpenCL)"
          description="Experimental: offloads all layers to the GPU. Off = the ARM-optimised CPU path, the reliable default. If loading fails or answers look wrong, turn it off."
          value={s.llm.gpuLayers > 0}
          isDisabled={loaded}
          onChange={(on) => s.setLlm({ gpuLayers: on ? 99 : 0 })}
        />
      </Pane>

      <Pane title="Without Wi-Fi download: adb push">
        <Text color="secondary">Download the GGUF on the laptop, then with the phone on USB (developer mode):</Text>
        <Text type="code" selectable>
          adb push {llm.variant.file} {ADB_PUSH_DIR}
        </Text>
        <Text color="secondary">If the app does not see it there, copy it into the app (debug builds):</Text>
        <Text type="code" selectable>
          {`adb push ${llm.variant.file} /data/local/tmp/\nadb shell run-as ${APP_PACKAGE} mkdir -p files/models\nadb shell run-as ${APP_PACKAGE} cp /data/local/tmp/${llm.variant.file} files/models/`}
        </Text>
        <Text type="supporting" color="secondary" selectable>
          App folder: {modelsDir().uri} · Source: {downloadUrl(llm.variant)}
        </Text>
      </Pane>

      <Pane title="Hugging Face token (optional)">
        <Text color="secondary">Not needed for the files above (not gated). Only for a gated repo. Stored in the phone's secure storage.</Text>
        <TextField label="Access token" value={token} onChange={setToken} placeholder="hf_…" secureTextEntry />
        <Button size="md" icon={Zap} label={token === s.hfToken ? 'Saved' : 'Save token'} isDisabled={token === s.hfToken} onPress={() => void s.setHfToken(token)} />
      </Pane>
    </ScrollView>
  )
}
