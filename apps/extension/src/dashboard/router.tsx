/** Dashboard hash router (AppFlow §3). Every route renders inside the guard. */
import { lazy, Suspense, type ReactNode } from 'react';
import { createHashRouter, Navigate, RouterProvider } from 'react-router';
import { ToastProvider } from '../ui/components/index.js';
import { Guard } from './guard.js';
import { AppLayout } from './layouts/AppLayout.js';
import { AuthLayout } from './layouts/AuthLayout.js';
import { Settings } from './screens/Settings.js';
import { Recovery } from './screens/Recovery.js';
import { Generator } from './screens/Generator.js';
import { EditPassword } from './screens/EditPassword.js';
import { PasswordDetail } from './screens/PasswordDetail.js';
import { AddPassword } from './screens/AddPassword.js';
import { AllPasswords } from './screens/AllPasswords.js';
import { Home } from './screens/Home.js';
import { RecoverVault } from './screens/RecoverVault.js';
import { Unlock } from './screens/Unlock.js';
import { RecoveryKey } from './screens/RecoveryKey.js';
import { SetupVault } from './screens/SetupVault.js';
import { ResetPassword } from './screens/ResetPassword.js';
import { ForgotPassword } from './screens/ForgotPassword.js';
import { Login } from './screens/Login.js';
import { VerifyEmail } from './screens/VerifyEmail.js';
import { Register } from './screens/Register.js';
import { Welcome } from './screens/Welcome.js';
import { SessionProvider } from './session.js';
import { useSettingsTheme } from './use-settings-theme.js';

const guarded = (el: ReactNode) => <Guard>{el}</Guard>;

// Dev-only gallery (plan 3.8): absent from production because `import.meta.env.DEV` is false.
const Gallery = import.meta.env.DEV
  ? lazy(() => import('./dev/ComponentGallery.js').then((m) => ({ default: m.ComponentGallery })))
  : null;

export function createDashboardRouter() {
  return createHashRouter([
    {
      element: guarded(<AuthLayout />),
      children: [
        { path: '/welcome', element: <Welcome /> },
        { path: '/register', element: <Register /> },
        { path: '/verify-email', element: <VerifyEmail /> },
        { path: '/login', element: <Login /> },
        { path: '/forgot-password', element: <ForgotPassword /> },
        { path: '/reset-password', element: <ResetPassword /> },
        { path: '/setup-vault', element: <SetupVault /> },
        { path: '/recovery-key', element: <RecoveryKey /> },
        { path: '/unlock', element: <Unlock /> },
        { path: '/recover-vault', element: <RecoverVault /> },
      ],
    },
    {
      element: guarded(<AppLayout />),
      children: [
        { path: '/', element: <Home /> },
        { path: '/passwords', element: <AllPasswords /> },
        { path: '/passwords/new', element: <AddPassword /> },
        { path: '/passwords/:id', element: <PasswordDetail /> },
        { path: '/passwords/:id/edit', element: <EditPassword /> },
        { path: '/generator', element: <Generator /> },
        { path: '/recovery', element: <Recovery /> },
        { path: '/settings', element: <Settings /> },
      ],
    },
    ...(Gallery === null
      ? []
      : [
          {
            path: '/__components',
            element: (
              <Suspense fallback={null}>
                <Gallery />
              </Suspense>
            ),
          },
        ]),
    // 404 → state home (the guard computes it from '/').
    { path: '*', element: <Navigate to="/" replace /> },
  ]);
}

function ThemeSync() {
  useSettingsTheme();
  return null;
}

export function DashboardApp({
  router = createDashboardRouter(),
}: {
  router?: ReturnType<typeof createDashboardRouter>;
}) {
  return (
    <ToastProvider>
      <ThemeSync />
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </ToastProvider>
  );
}
