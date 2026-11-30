import { send } from '../../lib/messaging.js';
import { PageHeader } from '../layouts/AppLayout.js';
import { GenerateButton } from './GeneratorModal.js';
import { PasswordForm } from './PasswordForm.js';

/** D13 Add password. */
export function AddPassword() {
  return (
    <>
      <PageHeader title="Add password" />
      <PasswordForm
        initial={{ url: '', username: '', password: '' }}
        onSave={(v, force) => send('vault.create', force ? { ...v, force: true } : v)}
        passwordAction={(set) => <GenerateButton onUse={set} />}
      />
    </>
  );
}
