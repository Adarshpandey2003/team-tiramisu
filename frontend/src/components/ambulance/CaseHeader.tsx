import { Badge } from '@astryxdesign/core/Badge'
import { Icon } from '@astryxdesign/core/Icon'
import { Step, Stepper } from '@astryxdesign/core/Stepper'
import { Text } from '@astryxdesign/core/Text'
import { MapPin, Phone } from 'lucide-react'
import type { Case, StrokeSigns } from '../../api/types'
import { caseTimelineStep, fmtTime, TIMELINE_STEPS } from '../../lib/format'
import { fmtLatLng } from '../../lib/geo'
import { LkwClock } from '../LkwClock'
import { Group } from '../ui/Pane'

const SIGN_LABELS: Record<keyof StrokeSigns, string> = {
  face: 'Face drooping',
  arm: 'Arm weakness',
  leg: 'Leg weakness',
  speech: 'Speech problems',
  gaze: 'Eyes turned',
  vision: 'Vision loss',
  neglect: 'Ignores one side',
}

const yesNo = (v: boolean | null) => (v === true ? 'Yes' : v === false ? 'No' : 'Unknown')

/** Where the patient is, how to reach the caller, what the caller reported, the clock and where the case stands. */
export function CaseHeader({ c, lkwIso }: { c: Case; lkwIso: string | null }) {
  const reported = c.extraction ? (Object.keys(SIGN_LABELS) as (keyof StrokeSigns)[]).filter((k) => c.extraction?.stroke_signs[k] === true) : []
  const place = c.address_text?.trim() || c.location.text?.trim() || fmtLatLng([c.location.lat, c.location.lng])
  const step = TIMELINE_STEPS.findIndex((s) => s.key === caseTimelineStep(c))
  const times: Record<string, string | null> = {
    onset: lkwIso,
    call: c.timestamps.call,
    on_scene: c.timestamps.on_scene,
    routing: c.timestamps.prealert,
    door: c.timestamps.arrived,
    treatment: c.timestamps.needle ?? c.timestamps.groin,
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span className="pt-1 text-secondary">
              <Icon icon={MapPin} size="sm" color="inherit" />
            </span>
            <Text type="large" weight="semibold">
              {place}
            </Text>
          </div>
          {c.callback_number ? (
            <a
              href={`tel:${c.callback_number.replace(/[^\d+]/g, '')}`}
              className="inline-flex min-h-12 w-fit items-center gap-2.5 rounded-md border border-border px-3 text-primary hover:bg-muted"
            >
              <Icon icon={Phone} size="sm" color="inherit" />
              <Text weight="semibold" hasTabularNumbers color="inherit">
                {c.callback_number}
              </Text>
            </a>
          ) : (
            <Text color="secondary">No callback number</Text>
          )}
          <Text type="supporting" color="secondary">
            Address and phone are for the crew only. The hospital never receives them.
          </Text>
        </div>
        <LkwClock lkwIso={lkwIso} size="lg" />
      </div>

      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <div className="flex flex-col">
          <Text type="supporting" color="secondary">
            Age
          </Text>
          <Text weight="semibold" hasTabularNumbers>
            {c.age ?? 'Unknown'}
          </Text>
        </div>
        <div className="flex flex-col">
          <Text type="supporting" color="secondary">
            Blood thinners
          </Text>
          <Text weight="semibold">{yesNo(c.anticoagulants)}</Text>
        </div>
        <div className="flex flex-col">
          <Text type="supporting" color="secondary">
            Sent
          </Text>
          <Text weight="semibold" hasTabularNumbers>
            {fmtTime(c.timestamps.dispatched)}
          </Text>
        </div>
      </div>

      {reported.length > 0 && (
        <Group label="The caller reported">
          <div className="flex flex-wrap gap-1.5">
            {reported.map((k) => (
              <Badge key={k} variant="error" label={SIGN_LABELS[k]} />
            ))}
          </div>
        </Group>
      )}

      <Stepper activeStep={step} label="Where this case stands" density="compact" indicatorPosition="on-track" horizontalOptions={{ minimumStepWidth: 72, collapsedVariant: "withLabel" }}>
        {TIMELINE_STEPS.map((s, i) => (
          <Step key={s.key} step={i} label={s.label} description={times[s.key] ? fmtTime(times[s.key]) : undefined} />
        ))}
      </Stepper>
    </div>
  )
}
