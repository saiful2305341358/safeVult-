/**
 * Dev-only component gallery (`#/__components`, plan step 3.8). Loaded only when
 * `import.meta.env.DEV`; a build-output test asserts it is absent from production.
 */
import type { CookieMeta } from '@securevault/shared';
import { Cookie, KeyRound, Plus, Settings, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import {
  Alert,
  BrandMark,
  Button,
  Card,
  CategoryBadge,
  Checkbox,
  CipherBlock,
  CodeInput,
  ConfirmDialog,
  CookieRow,
  EmptyState,
  FlagChip,
  PartyBadge,
  PasswordInput,
  RecoveryKeyInput,
  SearchInput,
  SegmentedControl,
  SidebarNavItem,
  SiteAvatar,
  Skeleton,
  StrengthMeter,
  Tabs,
  TextInput,
  Toggle,
  ToastProvider,
  VaultChip,
  useToast,
} from '../../ui/components/index.js';

export const GALLERY_TITLE = 'Component gallery';

const COOKIE: CookieMeta = {
  name: '_ga',
  domain: 'example.com',
  path: '/',
  secure: false,
  httpOnly: false,
  sameSite: 'no_restriction',
  session: false,
  expiresAt: Math.floor(Date.now() / 1000) + 400 * 86_400,
  partitioned: true,
  party: 'third',
  category: 'analytics',
  provider: 'Google Analytics',
  description: 'Distinguishes users.',
  guessed: false,
};

function Panel({ theme }: { theme: 'light' | 'dark' }) {
  const toast = useToast();
  const [pw, setPw] = useState('correct horse');
  const [code, setCode] = useState('12');
  const [rk, setRk] = useState('ABCD-EFGH');
  const [q, setQ] = useState('exa');
  const [on, setOn] = useState(true);
  const [checked, setChecked] = useState(false);
  const [seg, setSeg] = useState<'system' | 'light' | 'dark'>('system');
  const [tab, setTab] = useState<'site' | 'history'>('site');
  const [modal, setModal] = useState(false);
  return (
    <section data-theme={theme} className="flex flex-col gap-6 bg-bg p-6 text-text">
      <h2 className="text-h2">{theme === 'light' ? 'Light' : 'Dark'}</h2>
      <BrandMark />
      <div className="flex flex-wrap gap-2">
        {(['primary', 'secondary', 'ghost', 'danger', 'danger-ghost', 'accent'] as const).map(
          (v) => (
            <Button key={v} variant={v}>
              {v}
            </Button>
          ),
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" iconLeft={<Plus aria-hidden="true" className="size-4" />}>
          Small
        </Button>
        <Button size="lg">Large</Button>
        <Button loading>Loading</Button>
        <Button disabled>Disabled</Button>
      </div>
      <TextInput label="Email" placeholder="you@example.com" />
      <TextInput label="Email" defaultValue="not-an-email" error="Enter a valid email address." />
      <TextInput label="Disabled" disabled defaultValue="read me" />
      <PasswordInput
        label="Master Password"
        autoComplete="new-password"
        value={pw}
        onChange={(e) => {
          setPw(e.target.value);
        }}
        below={<StrengthMeter password={pw} />}
      />
      <CodeInput label="Verification code" value={code} onChange={setCode} />
      <RecoveryKeyInput label="Recovery Key" value={rk} onChange={setRk} />
      <SearchInput label="Search" value={q} onChange={setQ} placeholder="Search" />
      <Toggle checked={on} onChange={setOn} label="Tracking: On" />
      <Checkbox
        checked={checked}
        onChange={setChecked}
        label="I saved my Recovery Key somewhere safe."
      />
      <SegmentedControl
        label="Theme"
        value={seg}
        onChange={setSeg}
        options={[
          { value: 'system', label: 'System' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
      />
      <div className="flex flex-wrap gap-2">
        {(['essential', 'functional', 'analytics', 'advertising', 'unknown'] as const).map((c) => (
          <CategoryBadge key={c} category={c} />
        ))}
        <PartyBadge party="first" />
        <PartyBadge party="third" />
        <FlagChip>Secure</FlagChip>
        <FlagChip warn>SameSite=None</FlagChip>
        <VaultChip state="signed_out" />
        <VaultChip state="locked" />
        <VaultChip state="unlocked" />
      </div>
      <Tabs
        label="Popup"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'site', label: 'This site' },
          { id: 'history', label: 'History' },
        ]}
      >
        <ul className="pt-2">
          <CookieRow cookie={COOKIE} />
        </ul>
      </Tabs>
      <Card title="Saved logins">
        <p className="text-h1 tabular-nums">12</p>
      </Card>
      <Alert variant="info">This resets your account password only.</Alert>
      <Alert variant="warning" title="Recovery Key not confirmed" />
      <Alert variant="danger">Incorrect Master Password.</Alert>
      <Alert variant="success">Vault recovered.</Alert>
      <EmptyState
        icon={Cookie}
        title="No cookies found"
        description="Some sites store data in other ways."
      />
      <Skeleton className="h-10 w-full" />
      <CipherBlock label="IV (Base64)" value="q83vEjRWeJCrze8S" />
      <nav className="flex w-60 flex-col gap-1">
        <SidebarNavItem href="#/" icon={ShieldCheck} label="Dashboard" active />
        <SidebarNavItem href="#/passwords" icon={KeyRound} label="All Passwords" />
        <SidebarNavItem href="#/settings" icon={Settings} label="Settings" collapsed />
      </nav>
      <div className="flex gap-2">
        <SiteAvatar host="github.com" />
        <SiteAvatar host="wikipedia.org" />
      </div>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            toast.show({ message: 'Copied — clipboard clears in 60 s' });
          }}
        >
          Toast
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setModal(true);
          }}
        >
          Confirm dialog
        </Button>
      </div>
      <ConfirmDialog
        open={modal}
        title="Delete login?"
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          setModal(false);
        }}
        onCancel={() => {
          setModal(false);
        }}
      >
        This can&apos;t be undone.
      </ConfirmDialog>
    </section>
  );
}

export function ComponentGallery() {
  return (
    <ToastProvider>
      <main>
        <h1 className="p-6 text-h1">{GALLERY_TITLE}</h1>
        <div className="grid grid-cols-1 lg:grid-cols-2">
          <Panel theme="light" />
          <Panel theme="dark" />
        </div>
      </main>
    </ToastProvider>
  );
}
