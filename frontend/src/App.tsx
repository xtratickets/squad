import React, { useState, useEffect, useCallback } from 'react';
import Login from './components/Login';
import { LayoutGrid, ShoppingCart, Settings, LogOut, Shield, Users, Calendar, History, Wrench, Menu, X } from 'lucide-react';
import { useSocket } from './hooks/useSocket';
import { roomService } from './services/room.service';
import AdminDashboard from './views/Admin/AdminDashboard';
import StaffDashboard from './views/StaffDashboard';
import OrdersView from './views/OrdersView';
import OwnersView from './views/OwnersView';
import OwnerDashboardView from './views/OwnerDashboardView';
import ReservationsView from './views/ReservationsView';
import ShiftHistoryView from './views/ShiftHistoryView';
import GuestBookingView from './views/GuestBookingView';
import GuestOrderingView from './views/GuestOrderingView';
import OperationsDashboard from './views/OperationsDashboard';
import { systemService } from './services/system.service';
import { playGuestOrderSound } from './utils/sound';
import { BASE_URL, SESSION_EXPIRED_EVENT, getTokenExpiry } from './services/api';
import type { Room, Shift, User, SystemSettings } from './types';

// Handles both legacy format (role: "ADMIN" string) and new format (role: { name: "ADMIN" })
import toast, { Toaster } from 'react-hot-toast';
import { authService } from './services/auth.service';

const getRoleName = (user: User | null): string => {
  if (!user) return '';
  if (typeof user.role === 'string') return (user.role as string);
  return user.role?.name ?? '';
};

declare const __APP_VERSION__: string;

const App: React.FC = () => {
  const [token, setToken] = useState<string | null>(localStorage.getItem('squad_token'));
  const [user, setUser] = useState<User | null>(JSON.parse(localStorage.getItem('squad_user') || 'null'));
  const [activeView, setActiveView] = useState(() => {
    const savedUser = JSON.parse(localStorage.getItem('squad_user') || 'null');
    return getRoleName(savedUser) === 'OWNER' ? 'owner-dashboard' : getRoleName(savedUser) === 'OPERATION' ? 'operations' : 'dashboard';
  });
  const [rooms, setRooms] = useState<Room[]>([]);
  const [currentShift, setCurrentShift] = useState<Shift | null>(JSON.parse(localStorage.getItem('squad_shift') || 'null'));
  const [systemSettings, setSystemSettings] = useState<SystemSettings>({ systemName: 'SQUAD', systemLogo: '', version: '1.0.0' });
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    // Close sidebar on navigation on mobile
    if (isMobile) setSidebarOpen(false);
  }, [activeView, isMobile]);

  const fetchRooms = useCallback(async () => {
    try {
      const res = await roomService.getRooms();
      setRooms(res.data);
    } catch (err) {
      console.error('Error fetching rooms', err);
    }
  }, []);

  const handleUpdate = useCallback((type: string, data: unknown) => {
    if (type === 'room') void fetchRooms();
    if (type === 'guest_order_created') {
      // Ring for staff only: this socket also runs on guest pages (no token there)
      const role = (() => { try { const r = JSON.parse(localStorage.getItem('squad_user') || 'null')?.role; return typeof r === 'string' ? r : r?.name; } catch { return undefined; } })();
      if (localStorage.getItem('squad_token') && role !== 'OWNER') playGuestOrderSound();
    }
    if (type === 'shift') {
      if (data) {
        setCurrentShift(data as Shift);
        localStorage.setItem('squad_shift', JSON.stringify(data));
      } else {
        setCurrentShift(null);
        localStorage.removeItem('squad_shift');
      }
    }
    // fetchRooms is stable (empty deps in useCallback), safe to ignore here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useSocket(BASE_URL, handleUpdate);

  useEffect(() => {
    systemService.getSettings().then(res => {
      setSystemSettings(res.data);
      // Update document title and favicon
      document.title = `${(res.data?.systemName || 'SQUAD').toUpperCase()} POS`;
      if (res.data.systemLogo) {
        let link: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
        if (!link) {
          link = document.createElement('link');
          link.rel = 'shortcut icon';
          document.getElementsByTagName('head')[0].appendChild(link);
        }
        link.href = res.data.systemLogo;
      }
    }).catch(console.error);
  }, []);

  // Fetch rooms and active shift on initial auth
  useEffect(() => {
    if (token) {
      void fetchRooms();
      if (!currentShift) {
        roomService.getActiveShift().then(res => {
          if (res.data) {
            setCurrentShift(res.data);
            localStorage.setItem('squad_shift', JSON.stringify(res.data));
          }
        }).catch(() => { /* ignore 404 */ });
      }
    }
    // currentShift intentionally omitted: refetching on every shift change would loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleLogin = (newToken: string, newUser: User) => {
    localStorage.setItem('squad_token', newToken);
    localStorage.setItem('squad_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);

    // Redirect based on role
    const role = getRoleName(newUser);
    if (role === 'OWNER') {
      setActiveView('owner-dashboard');
    } else if (role === 'OPERATION') {
      setActiveView('operations');
    } else {
      setActiveView('dashboard');
    }
  };

  const handleLogout = useCallback(() => {
    authService.logout();
    localStorage.removeItem('squad_shift');
    setCurrentShift(null);
    setToken(null);
    setUser(null);
  }, []);

  // Force re-login when the session ends (expired/invalid token reported by the API,
  // or the stored token's own expiry time passing).
  useEffect(() => {
    const onExpired = () => {
      handleLogout();
      toast.error('Your session has ended. Please log in again.');
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [handleLogout]);

  useEffect(() => {
    if (!token) return;
    const expiresAt = getTokenExpiry(token);
    if (expiresAt === null) return;
    const ms = expiresAt - Date.now();
    if (ms <= 0) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      return;
    }
    const timer = setTimeout(() => window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)), Math.min(ms, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [token]);

  const isGuestBooking = window.location.hash.includes('#/book') || window.location.pathname.includes('/book');
  const isGuestRoom = window.location.hash.includes('#/room/') || window.location.pathname.includes('/room/') ||
    window.location.hash.includes('#/order/') || window.location.pathname.includes('/order/');

  if (isGuestBooking) {
    return <GuestBookingView systemSettings={systemSettings} />;
  }

  if (isGuestRoom) {
    const match = window.location.hash.match(/#\/(?:room|order)\/([a-zA-Z0-9-]+)/) || window.location.pathname.match(/\/(?:room|order)\/([a-zA-Z0-9-]+)/);
    const roomId = match ? match[1] : '';
    if (roomId) return <GuestOrderingView roomId={roomId} systemSettings={systemSettings} />;
  }

  if (!token) {
    return <Login onLogin={handleLogin} systemSettings={systemSettings} />;
  }

  return (
    <div style={{ display: 'flex', height: '100vh' }}>
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            background: 'var(--surface-solid)',
            color: 'var(--text)',
            border: '1px solid var(--border)',
            backdropFilter: 'blur(10px)',
          },
          success: {
            iconTheme: {
              primary: 'var(--primary)',
              secondary: '#000',
            },
          },
        }}
      />
      <aside className="no-print" style={{
        width: '260px',
        background: 'var(--surface-solid)',
        backdropFilter: 'blur(20px)',
        borderRight: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        padding: '30px 0',
        zIndex: 1000,
        position: isMobile ? 'fixed' : 'relative',
        height: '100vh',
        left: 0,
        top: 0,
        transform: isMobile && !sidebarOpen ? 'translateX(-100%)' : 'translateX(0)',
        transition: 'transform 0.3s ease-in-out',
        boxShadow: isMobile && sidebarOpen ? '20px 0 50px rgba(0,0,0,0.5)' : 'none',
      }}>
        {isMobile && sidebarOpen && (
          <button
            onClick={() => setSidebarOpen(false)}
            style={{
              position: 'absolute',
              right: '15px',
              top: '15px',
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer'
            }}
          >
            <X size={24} />
          </button>
        )}
        <div style={{
          fontSize: '28px',
          fontWeight: '800',
          color: 'var(--primary)',
          textAlign: 'center',
          marginBottom: '50px',
          letterSpacing: '4px',
          textShadow: '0 0 20px rgba(0, 230, 118, 0.3)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '10px'
        }}>
          {systemSettings.systemLogo && (
            <img src={systemSettings.systemLogo} alt="Logo" style={{ width: '60px', borderRadius: '12px' }} />
          )}
          {systemSettings?.systemName?.toUpperCase() || 'SQUAD'}
        </div>

        <nav>
          <ul style={{ listStyle: 'none' }}>
            {getRoleName(user) !== 'OWNER' && getRoleName(user) !== 'OPERATION' && (
              <>
                <li onClick={() => setActiveView('dashboard')} style={navItemStyle(activeView === 'dashboard')}>
                  <LayoutGrid size={20} /> Dashboard
                </li>
                <li onClick={() => setActiveView('orders')} style={navItemStyle(activeView === 'orders')}>
                  <ShoppingCart size={20} /> Orders
                </li>
                <li onClick={() => setActiveView('owners')} style={navItemStyle(activeView === 'owners')}>
                  <Users size={20} /> Owners
                </li>
                <li onClick={() => setActiveView('reservations')} style={navItemStyle(activeView === 'reservations')}>
                  <Calendar size={20} /> Reservations
                </li>
                <li onClick={() => setActiveView('history')} style={navItemStyle(activeView === 'history')}>
                  <History size={20} /> Shift History
                </li>
              </>
            )}
            {getRoleName(user) === 'OWNER' && (
              <li onClick={() => setActiveView('owner-dashboard')} style={navItemStyle(activeView === 'owner-dashboard')}>
                <LayoutGrid size={20} /> My Dashboard
              </li>
            )}
            {getRoleName(user) === 'ADMIN' && (
              <>
                <li onClick={() => setActiveView('admin')} style={navItemStyle(activeView === 'admin')}>
                  <Shield size={20} /> Admin
                </li>
                <li onClick={() => setActiveView('settings')} style={navItemStyle(activeView === 'settings')}>
                  <Settings size={20} /> Settings
                </li>
              </>
            )}
            {getRoleName(user) === 'OPERATION' && (
              <li onClick={() => setActiveView('operations')} style={navItemStyle(activeView === 'operations')}>
                <Wrench size={20} /> Operations
              </li>
            )}
          </ul>
        </nav>

        <div style={{ marginTop: 'auto', padding: '20px', borderTop: '1px solid var(--border)' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '12px', marginBottom: '5px' }}>SHIFT: {currentShift ? 'ACTIVE' : 'CLOSED'}</div>
          {currentShift ? (
            <div style={{ color: 'var(--primary)', fontSize: '11px', marginBottom: '10px' }}>ID: {currentShift.id.slice(0, 8)}</div>
          ) : null}
          <button onClick={handleLogout} className="secondary" style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '10px' }}>
            <LogOut size={16} /> LOGOUT
          </button>
          <div style={{ color: 'var(--text-muted)', fontSize: '11px', textAlign: 'center', marginTop: '12px', opacity: 0.7 }}>v{__APP_VERSION__}</div>
        </div>
      </aside>

      {isMobile && sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            backdropFilter: 'blur(4px)',
            zIndex: 999
          }}
        />
      )}

      <main style={{
        flex: 1,
        minWidth: 0,
        padding: isMobile ? '20px' : '40px',
        overflowY: 'auto',
        overflowX: 'hidden',
        position: 'relative'
      }}>
        <header className="no-print" style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: isMobile ? '20px' : '40px',
          gap: '15px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
            {isMobile && (
              <button
                onClick={() => setSidebarOpen(true)}
                style={{
                  background: 'rgba(255,255,255,0.05)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                  padding: '8px',
                  borderRadius: '10px',
                  cursor: 'pointer'
                }}
              >
                <Menu size={24} />
              </button>
            )}
            <h1 style={{ fontSize: isMobile ? '20px' : '32px', fontWeight: '700', margin: 0 }}>
              {activeView?.toUpperCase().replace('-', ' ') || 'VIEW'}
            </h1>
          </div>
          <div style={{
            color: 'var(--primary)',
            fontWeight: 'bold',
            fontSize: isMobile ? '12px' : '14px',
            textAlign: 'right'
          }}>
            {user?.username} <span style={{ opacity: 0.6, fontWeight: 'normal' }}>({user?.role.name})</span>
          </div>
        </header>

        {activeView === 'dashboard' && (
          <StaffDashboard
            rooms={rooms}
            fetchRooms={() => void fetchRooms()}
            currentShift={currentShift}
            onShiftChange={setCurrentShift}
            username={user?.username ?? 'Staff'}
            userRole={getRoleName(user)}
          />
        )}
        {activeView === 'orders' && <OrdersView rooms={rooms} currentShift={currentShift} />}
        {activeView === 'owners' && <OwnersView currentShift={currentShift} />}
        {activeView === 'owner-dashboard' && <OwnerDashboardView />}
        {activeView === 'reservations' && <ReservationsView />}
        {activeView === 'history' && <ShiftHistoryView user={user} />}
        {activeView === 'admin' && getRoleName(user) === 'ADMIN' && <AdminDashboard />}
        {activeView === 'operations' && getRoleName(user) === 'OPERATION' && <OperationsDashboard />}
        {activeView === 'settings' && (
          <div style={{ color: 'var(--text-muted)' }}>Staff settings coming soon...</div>
        )}
      </main>
    </div>
  );
};

const navItemStyle = (active: boolean): React.CSSProperties => ({
  padding: '16px 30px',
  cursor: 'pointer',
  transition: 'all 0.3s',
  display: 'flex',
  alignItems: 'center',
  gap: '15px',
  color: active ? 'var(--primary)' : 'var(--text-muted)',
  fontWeight: '500',
  background: active ? 'linear-gradient(90deg, rgba(0, 230, 118, 0.1) 0%, transparent 100%)' : 'transparent',
  borderLeft: active ? '4px solid var(--primary)' : '4px solid transparent',
});

export default App;
