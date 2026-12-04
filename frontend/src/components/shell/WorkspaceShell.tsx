import { AppShell } from '@astryxdesign/core/AppShell'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import { TopNav, TopNavHeading } from '@astryxdesign/core/TopNav'
import { useQueryClient } from '@tanstack/react-query'
import { Check, LogOut, Monitor, Moon, Repeat, Sun } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession, workspacePath, type Session } from '../../auth/session'
import { useColorMode, type ColorMode } from '../../hooks/useColorMode'
import { useApiHealth } from '../../hooks/useLlmHealth'
import { BrandMark, ROLE_LABEL, RoleTile } from '../brand'

function BackendStatus() {
  const { isSuccess, isError } = useApiHealth()
  if (isSuccess) return null // quiet when all is well; pages show their own live state
  return (
    <HStack gap={1.5} vAlign="center">
      <StatusDot
        variant={isError ? 'error' : 'neutral'}
        isPulsing={!isError}
        label={isError ? 'Backend offline' : 'Connecting'}
      />
      <Text type="supporting" color="secondary">
        {isError ? 'Backend offline' : 'Connecting'}
      </Text>
    </HStack>
  )
}

const MODES: { mode: ColorMode; label: string; icon: typeof Sun }[] = [
  { mode: 'system', label: 'Match system', icon: Monitor },
  { mode: 'light', label: 'Light', icon: Sun },
  { mode: 'dark', label: 'Dark', icon: Moon },
]

function AccountMenu({ session }: { session: Session }) {
  const { signOut } = useSession()
  const { mode, setMode } = useColorMode()
  const navigate = useNavigate()
  const qc = useQueryClient()
  return (
    <DropdownMenu
      alignment="end"
      menuWidth={240}
      hasChevron
      button={{ label: 'Account', variant: 'ghost', icon: <RoleTile role={session.role} size="sm" strong />, children: session.id }}
      items={[
        {
          type: 'section',
          title: 'Appearance',
          items: MODES.map((m) => ({
            label: m.label,
            icon: m.icon,
            onClick: () => setMode(m.mode),
            endContent: mode === m.mode ? <Icon icon={Check} size="sm" label="Selected" /> : undefined,
          })),
        },
        { type: 'divider' },
        { label: 'Switch workspace', icon: Repeat, onClick: () => navigate('/login') },
        {
          label: 'Sign out',
          icon: LogOut,
          variant: 'destructive',
          onClick: () => {
            signOut()
            qc.clear()
            navigate('/login', { replace: true })
          },
        },
      ]}
    />
  )
}

/** App frame for a signed-in workspace: brand, who this tab is, page status, account menu. */
export function WorkspaceShell({ session, children }: { session: Session; children: ReactNode }) {
  return (
    <AppShell
      height="fill"
      variant="surface"
      topNav={
        <TopNav
          label="Workspace"
          heading={<TopNavHeading logo={<BrandMark size={22} />} heading="Time is Brain" headingHref={workspacePath(session)} />}
          startContent={
            <HStack gap={2} vAlign="center" className="border-l border-border pl-4">
              <VStack gap={0}>
                <Text type="label" weight="semibold" maxLines={1}>
                  {session.name}
                </Text>
                <Text type="supporting" color="secondary" maxLines={1}>
                  {ROLE_LABEL[session.role]}
                </Text>
              </VStack>
            </HStack>
          }
          endContent={
            <HStack gap={3} vAlign="center">
              <BackendStatus />
              <AccountMenu session={session} />
            </HStack>
          }
        />
      }
    >
      {children}
    </AppShell>
  )
}
