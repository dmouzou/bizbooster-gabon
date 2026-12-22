import React, { useState, useEffect, useRef } from 'react';
import {
  Bell,
  CheckCheck,
  X,
  AlertTriangle,
  CheckCircle2,
  Info,
  Sparkles,
  FileText,
  Building2,
  CreditCard,
} from 'lucide-react';
import { UserNotificationItem } from '../types';
import {
  markAllUserNotificationsRead,
  markUserNotificationRead,
} from '../services/notificationService';

interface NotificationBellProps {
  notifications: UserNotificationItem[];
  unreadCountOverride?: number;
  onNavigate?: (notif: UserNotificationItem) => void;
  onOpenNotificationsTab?: () => void;
}

function getNotifIcon(notif: UserNotificationItem) {
  if (notif.type === 'ALERT_DIGEST') return <Sparkles className="w-4 h-4 text-amber-600" />;
  if (notif.type.includes('APPLICATION')) return <FileText className="w-4 h-4 text-indigo-600" />;
  if (notif.type.includes('EMPLOYER') || notif.type.includes('COMPANY')) {
    return <Building2 className="w-4 h-4 text-teal-600" />;
  }
  if (notif.type.includes('PAYMENT')) return <CreditCard className="w-4 h-4 text-emerald-700" />;
  if (notif.severity === 'ERROR' || notif.type.includes('REJECTED')) {
    return <AlertTriangle className="w-4 h-4 text-rose-600" />;
  }
  if (notif.severity === 'SUCCESS' || notif.type.includes('VALIDATED') || notif.type.includes('VERIFIED')) {
    return <CheckCircle2 className="w-4 h-4 text-emerald-600" />;
  }
  return <Info className="w-4 h-4 text-sky-600" />;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  notifications,
  unreadCountOverride,
  onNavigate,
  onOpenNotificationsTab,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const localUnread = notifications.filter((n) => !n.isRead).length;
  const unreadCount = typeof unreadCountOverride === 'number'
    ? Math.max(unreadCountOverride, localUnread)
    : localUnread;

  useEffect(() => {
    if (!isOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  const handleItemClick = async (notif: UserNotificationItem) => {
    if (!notif.isRead) {
      markUserNotificationRead(notif.id).catch(() => {});
    }
    setIsOpen(false);
    onNavigate?.(notif);
  };

  const handleMarkAll = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await markAllUserNotificationsRead();
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-label={`Notifications (${unreadCount} non lue${unreadCount > 1 ? 's' : ''})`}
        id="header-notifications-bell"
        className="relative w-11 h-11 sm:w-10 sm:h-10 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center border border-slate-200 transition-colors cursor-pointer shrink-0"
      >
        <Bell className="w-4 h-4 sm:w-5 sm:h-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center shadow-sm">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Centre de notifications"
          className="fixed sm:absolute right-2 sm:right-0 left-2 sm:left-auto top-16 sm:top-full sm:mt-2 sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-2xl z-50 overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                Notifications
              </h3>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0
                  ? `${unreadCount} non lue${unreadCount > 1 ? 's' : ''}`
                  : 'Tout est à jour'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={markingAll}
                  onClick={handleMarkAll}
                  className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 px-2 py-1 rounded-lg hover:bg-emerald-50 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Tout lire</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Fermer"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                Aucune notification pour le moment.
              </div>
            ) : (
              notifications.slice(0, 20).map((notif) => (
                <button
                  key={notif.id}
                  type="button"
                  onClick={() => handleItemClick(notif)}
                  className={`w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-slate-50 transition-colors cursor-pointer ${
                    !notif.isRead ? 'bg-emerald-50/40' : 'bg-white'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">{getNotifIcon(notif)}</div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className={`text-xs truncate ${!notif.isRead ? 'font-black text-slate-900' : 'font-semibold text-slate-700'}`}>
                        {notif.title}
                      </p>
                      {!notif.isRead && (
                        <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{notif.message}</p>
                    <p className="text-[10px] text-slate-400">
                      {notif.dispatchedAt
                        ? new Date(notif.dispatchedAt).toLocaleString('fr-FR')
                        : ''}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          {onOpenNotificationsTab && (
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onOpenNotificationsTab();
                }}
                className="w-full text-center text-xs font-black text-emerald-700 hover:text-emerald-900 cursor-pointer"
              >
                Gérer mes alertes & candidatures →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
