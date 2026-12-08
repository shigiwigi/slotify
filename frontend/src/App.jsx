import { useEffect, useState } from "react";
import { onIdTokenChanged, signOut } from "firebase/auth";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { auth, firebaseConfigured } from "./config/firebase";
import AdminDashboard from "./pages/AdminDashboard";
import AuthPage from "./pages/AuthPage";
import CustomerDashboard from "./pages/CustomerDashboard";

function AppMessage({ children }) {
  return <div className="mx-auto max-w-xl p-8 text-sm text-slate-200">{children}</div>;
}

export default function App() {
  const [session, setSession] = useState(undefined);

  useEffect(() => {
    if (!auth) return undefined;
    let revision = 0;
    const unsubscribe = onIdTokenChanged(auth, async (user) => {
      const currentRevision = ++revision;
      const result = user ? await user.getIdTokenResult().catch(() => null) : null;
      if (currentRevision === revision) {
        setSession(user ? { user, role: result?.claims.slotifyRole } : null);
      }
    });
    return () => {
      ++revision;
      unsubscribe();
    };
  }, []);

  const admin = session?.role === "admin";
  const customer = session?.role === "customer";
  const landing = admin ? "/admin/camera" : "/customer/grid";

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 font-sans antialiased">
      {!firebaseConfigured ? (
        <AppMessage>Configure Firebase in frontend/.env.local to start Slotify.</AppMessage>
      ) : session === undefined ? (
        <AppMessage>Checking your session…</AppMessage>
      ) : session && !admin && !customer ? (
        <AppMessage>
          <p>This account needs a Slotify role. Ask the project administrator for access, then sign in again.</p>
          <button className="mt-4 underline" onClick={() => signOut(auth)}>Sign out</button>
        </AppMessage>
      ) : (
        <BrowserRouter>
          <Routes>
            <Route path="/auth" element={session ? <Navigate to={landing} replace /> : <AuthPage />} />
            <Route path="/admin" element={<Navigate to="/admin/camera" replace />} />
            <Route path="/admin/:tab" element={admin ? <AdminDashboard /> : <Navigate to={session ? landing : "/auth"} replace />} />
            <Route path="/customer" element={<Navigate to="/customer/grid" replace />} />
            <Route path="/customer/:tab" element={session ? <CustomerDashboard key={session.user.uid} user={session.user} isAdmin={admin} /> : <Navigate to="/auth" replace />} />
            <Route path="*" element={<Navigate to={session ? landing : "/auth"} replace />} />
          </Routes>
        </BrowserRouter>
      )}
    </div>
  );
}
