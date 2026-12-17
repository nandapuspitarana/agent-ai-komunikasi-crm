'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect } from 'react';
import {
  User,
  Users,
  Lock,
  Building2,
  Eye,
  EyeOff,
  Save,
  Plus,
  Edit2,
  Trash2,
  CheckCircle,
  AlertCircle,
  LogOut,
  UserSearch,
  Mail,
  Headphones,
  FileText,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import ImageUpload from '@/components/ImageUpload';
import VisitorConfigPanel from '@/components/settings/VisitorConfigPanel';
import EmailSmtpConfigPanel from '@/components/settings/EmailSmtpConfigPanel';
import { getVisitorConfig, VisitorConfig, DEFAULT_EMAIL_CONFIG } from '@/lib/visitor-config';

import { useTranslation } from '@/lib/i18n/I18nContext';

type TabType = 'account' | 'users' | 'audit-logs' | 'tenant' | 'email-smtp' | 'visitors-config';

export default function SettingsPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const [activeTab, setActiveTab] = useState<TabType>('account');

  // Role-based access: AGENTs only manage their own account; tenant settings and users are for
  // BUSINESS_PARTNER / SUPER_ADMIN; audit logs are Super-Admin only (GET /api/audit-logs).
  const currentRole = (session?.user as any)?.role as string | undefined;
  const currentUserId = session?.user?.id;
  const isSuperAdmin = currentRole === 'SUPER_ADMIN';
  const canManageSettings = isSuperAdmin || currentRole === 'BUSINESS_PARTNER';
  /** Mirrors PUT /api/users/[id]: Super Admin for anyone, a Business Partner for their agents; never your own account. */
  const canToggleActive = (user: any) =>
    !!user && user.id !== currentUserId && (isSuperAdmin || (currentRole === 'BUSINESS_PARTNER' && user.role === 'AGENT'));
  /** Mirrors PUT /api/users/[id] (canActOnUser): Super Admin for anyone, a Business Partner for themselves and their agents. */
  const canEditUser = (user: any) =>
    !!user && (isSuperAdmin || user.id === currentUserId || (currentRole === 'BUSINESS_PARTNER' && user.role === 'AGENT'));
  /** Mirrors DELETE /api/users/[id]: Super Admin for anyone, a Business Partner for their agents; never yourself. */
  const canDeleteUser = (user: any) =>
    !!user && user.id !== currentUserId && (isSuperAdmin || (currentRole === 'BUSINESS_PARTNER' && user.role === 'AGENT'));
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Users state
  const [users, setUsers] = useState<any[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [isUpdatingUser, setIsUpdatingUser] = useState(false);
  const [isAddingUser, setIsAddingUser] = useState(false);
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'AGENT', tenantId: '' });
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [tenantsList, setTenantsList] = useState<any[]>([]);
  const [newTenantName, setNewTenantName] = useState('');

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);

  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  // Tenant settings state
  const [tenant, setTenant] = useState<any>(null);
  const [tenantLoading, setTenantLoading] = useState(false);
  const [tenantSaveLoading, setTenantSaveLoading] = useState(false);
  const [visitorConfig, setVisitorConfig] = useState<VisitorConfig | null>(null);

  // Fetch users & tenants
  useEffect(() => {
    if (activeTab === 'users' || activeTab === 'tenant') {
      fetchUsers();
      if ((session?.user as any)?.role === 'SUPER_ADMIN') {
        fetchTenantsList();
      }
    }
  }, [activeTab, session]);

  const fetchTenantsList = async () => {
    try {
      const res = await fetch('/api/tenants');
      if (res.ok) {
        const data = await res.json();
        setTenantsList(data.tenants || []);
      }
    } catch (error) {
      console.error('Failed to fetch tenants:', error);
    }
  };

  // Fetch audit logs
  useEffect(() => {
    if (activeTab === 'audit-logs') {
      fetchAuditLogs();
    }
  }, [activeTab]);

  // Fetch tenant settings
  useEffect(() => {
    if (activeTab === 'tenant' || activeTab === 'visitors-config' || activeTab === 'email-smtp') {
      fetchTenantSettings();
    }
  }, [activeTab]);

  const fetchTenantSettings = async () => {
    setTenantLoading(true);
    try {
      const res = await fetch('/api/tenant');
      if (res.ok) {
        const data = await res.json();
        setTenant(data.tenant);
        if (data.tenant?.visitorConfig) {
          setVisitorConfig(getVisitorConfig(data.tenant.visitorConfig));
        } else {
          setVisitorConfig(getVisitorConfig({}));
        }
      }
    } catch (error) {
      console.error('Failed to fetch tenant:', error);
    } finally {
      setTenantLoading(false);
    }
  };

  const handleTenantSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant) return;
    setTenantSaveLoading(true);
    try {
      const res = await fetch('/api/tenant', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: tenant.name,
          aiSystemPrompt: tenant.aiSystemPrompt,
          humanHandoffEnabled: tenant.humanHandoffEnabled !== undefined ? tenant.humanHandoffEnabled : true,
          fallbackEmail: tenant.fallbackEmail || null,
          handoffAgentId: tenant.handoffAgentId,
          activeFlowId: tenant.activeFlowId,
          themeBrandColor: tenant.themeBrandColor,
          themeUserBubbleColor: tenant.themeUserBubbleColor,
          themeBotBubbleColor: tenant.themeBotBubbleColor,
          themeBrandLogo: tenant.themeBrandLogo,
          botAvatarUrl: tenant.botAvatarUrl,
          widgetPosition: tenant.widgetPosition,
          widgetIconUrl: tenant.widgetIconUrl,
          visitorConfig: visitorConfig,
        }),
      });
      if (res.ok) {
        alert('Tenant settings saved successfully!');
      } else {
        alert('Failed to save settings');
      }
    } catch (error) {
      console.error(error);
      alert('Error saving tenant settings');
    } finally {
      setTenantSaveLoading(false);
    }
  };

  const fetchUsers = async () => {
    setUsersLoading(true);
    try {
      const res = await fetch('/api/users');
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users || []);
      }
    } catch (error) {
      console.error('Failed to fetch users:', error);
    } finally {
      setUsersLoading(false);
    }
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setIsUpdatingUser(true);
    try {
      const res = await fetch(`/api/users/${editingUser.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editingUser.name,
          email: editingUser.email,
          role: editingUser.role,
          isActive: editingUser.isActive,
          avatarUrl: editingUser.avatarUrl,
        }),
      });

      if (res.ok) {
        setEditingUser(null);
        fetchUsers();
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to update user');
      }
    } catch (error) {
      console.error(error);
      alert('Error updating user');
    } finally {
      setIsUpdatingUser(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreatingUser(true);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newUser.name,
          email: newUser.email,
          password: newUser.password,
          role: newUser.role,
          tenantId: newUser.tenantId === 'NEW' ? undefined : (newUser.tenantId || undefined),
          newTenantName: newUser.tenantId === 'NEW' ? newTenantName : undefined,
          isActive: true,
          avatarUrl: (newUser as any).avatarUrl,
        }),
      });

      if (res.ok) {
        setIsAddingUser(false);
        setNewUser({ name: '', email: '', password: '', role: 'AGENT', tenantId: '' });
        setNewTenantName('');
        fetchUsers();
        if ((session?.user as any)?.role === 'SUPER_ADMIN') fetchTenantsList();
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to create user');
      }
    } catch (error) {
      console.error(error);
      alert('Error creating user');
    } finally {
      setIsCreatingUser(false);
    }
  };

  const fetchAuditLogs = async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch('/api/audit-logs?limit=20');
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.logs || []);
      } else {
        // Do not pretend there are no logs when the request failed (e.g. 403)
        setAuditLogs([]);
        setAuditError(t('settings', 'auditLoadError', 'Could not load the audit logs. Please try again.'));
      }
    } catch (error) {
      console.error('Failed to fetch audit logs:', error);
      setAuditLogs([]);
      setAuditError(t('settings', 'auditLoadError', 'Could not load the audit logs. Please try again.'));
    } finally {
      setAuditLoading(false);
    }
  };

  const handleDeleteUser = async (user: any) => {
    if (!canDeleteUser(user)) return;
    const label = user.name || user.email;
    const question = t('settings', 'confirmDeleteUser', 'Delete user {name}? This cannot be undone.').replace('{name}', label);
    if (!window.confirm(question)) return;
    setDeletingUserId(user.id);
    try {
      const res = await fetch(`/api/users/${user.id}`, { method: 'DELETE' });
      if (res.ok) {
        fetchUsers();
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || t('settings', 'deleteUserFailed', 'Failed to delete user'));
      }
    } catch (error) {
      console.error(error);
      alert(t('settings', 'deleteUserFailed', 'Failed to delete user'));
    } finally {
      setDeletingUserId(null);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordLoading(true);
    setPasswordMessage(null);

    try {
      const res = await fetch(`/api/users/${session?.user?.id}/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
          confirmPassword: passwordForm.confirmPassword,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setPasswordMessage({ type: 'error', text: data.error || 'Failed to change password' });
      } else {
        setPasswordMessage({ type: 'success', text: 'Password changed successfully!' });
        setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      }
    } catch (error) {
      setPasswordMessage({ type: 'error', text: 'An error occurred. Please try again.' });
    } finally {
      setPasswordLoading(false);
    }
  };

  const allTabs = [
    { id: 'account', label: t('settings', 'tabAccount'), icon: User, visible: true },
    { id: 'users', label: t('settings', 'tabUsers'), icon: Users, visible: canManageSettings },
    { id: 'audit-logs', label: t('settings', 'tabAudit'), icon: LogOut, visible: isSuperAdmin },
    { id: 'tenant', label: t('settings', 'tabTenant'), icon: Building2, visible: canManageSettings },
    { id: 'email-smtp', label: t('settings', 'tabEmail', 'Email & SMTP'), icon: Mail, visible: canManageSettings },
    { id: 'visitors-config', label: 'Prospek', icon: UserSearch, visible: canManageSettings },
  ];
  const tabs = allTabs.filter((tab) => tab.visible);
  const isTabVisible = (id: TabType) => tabs.some((tab) => tab.id === id);

  return (
    <div className="p-8 max-w-6xl mx-auto">
      {/* Page Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-slate-900">{t('settings', 'title')}</h1>
        <p className="text-slate-600 mt-2">{t('settings', 'subtitle')}</p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-8 border-b border-slate-200">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as TabType)}
              className={`px-4 py-3 font-medium text-sm border-b-2 transition-colors flex items-center gap-2 ${
                isActive
                  ? 'border-brand-light text-brand'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon size={18} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="bg-white rounded-lg shadow-sm border border-slate-200">
        {/* Account Tab */}
        {activeTab === 'account' && (
          <div className="p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-6">{t('settings', 'changePassword')}</h2>

            <form onSubmit={handlePasswordChange} className="max-w-md space-y-5">
              {/* Current Password */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  {t('settings', 'currentPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={passwordForm.currentPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, currentPassword: e.target.value })
                    }
                    className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all"
                    placeholder="Enter current password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700"
                  >
                    {showCurrentPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* New Password */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  {t('settings', 'newPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={passwordForm.newPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, newPassword: e.target.value })
                    }
                    className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all"
                    placeholder="Enter new password (min 8 chars)"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700"
                  >
                    {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  {t('settings', 'confirmPassword')}
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={passwordForm.confirmPassword}
                    onChange={(e) =>
                      setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })
                    }
                    className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all"
                    placeholder="Confirm new password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700"
                  >
                    {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* Message */}
              {passwordMessage && (
                <div
                  className={`p-4 rounded-lg flex items-center gap-3 ${
                    passwordMessage.type === 'success'
                      ? 'bg-green-50 text-green-800 border border-green-200'
                      : 'bg-red-50 text-red-800 border border-red-200'
                  }`}
                >
                  {passwordMessage.type === 'success' ? (
                    <CheckCircle size={20} />
                  ) : (
                    <AlertCircle size={20} />
                  )}
                  <span className="text-sm font-medium">{passwordMessage.text}</span>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                disabled={passwordLoading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-brand text-white font-medium rounded-lg hover:bg-brand-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Save size={18} />
                {passwordLoading ? t('settings', 'saving') : t('settings', 'savePassword')}
              </button>
            </form>
          </div>
        )}

        {/* Users Tab */}
        {activeTab === 'users' && isTabVisible('users') && (
          <div className="p-8">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-bold text-slate-900">{t('settings', 'userManagement')}</h2>
              <button 
                onClick={() => setIsAddingUser(true)}
                className="flex items-center gap-2 px-4 py-2 bg-brand text-white font-medium rounded-lg hover:bg-brand-hover transition-colors"
              >
                <Plus size={18} />
                {t('settings', 'addUser')}
              </button>
            </div>

            {usersLoading ? (
              <div className="text-center py-8">
                <div className="inline-block w-8 h-8 border-4 border-slate-200 border-t-brand rounded-full animate-spin"></div>
                <p className="text-slate-600 mt-3">{t('settings', 'loadingUsers')}</p>
              </div>
            ) : users.length === 0 ? (
              <div className="text-center py-8 text-slate-500">
                <p>{t('settings', 'noUsers')}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('settings', 'name')}</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('settings', 'email')}</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('settings', 'role')}</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('settings', 'status')}</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('settings', 'lastLogin')}</th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-700">{t('settings', 'actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {users.map((user) => (
                      <tr key={user.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3 text-slate-900 font-medium">{user.name || 'N/A'}</td>
                        <td className="px-4 py-3 text-slate-600">{user.email}</td>
                        <td className="px-4 py-3">
                          <span className={`px-2.5 py-0.5 font-medium rounded-full text-xs ${
                            user.role === 'SUPER_ADMIN' ? 'bg-purple-100 text-purple-700' :
                            user.role === 'AGENT' ? 'bg-brand-bg text-brand-hover' :
                            'bg-green-100 text-green-700'
                          }`}>
                            {user.role}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2.5 py-0.5 font-medium rounded-full text-xs ${
                            user.isActive ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                          }`}>
                            {user.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : 'Never'}
                        </td>
                        <td className="px-4 py-3 text-right flex items-center justify-end gap-2">
                          {canEditUser(user) && (
                            <button
                              onClick={() => setEditingUser(user)}
                              title={t('settings', 'editUser')}
                              aria-label={t('settings', 'editUser')}
                              className="p-2 text-brand hover:bg-brand-bg rounded-lg transition-colors"
                            >
                              <Edit2 size={16} />
                            </button>
                          )}
                          {canDeleteUser(user) && (
                            <button
                              onClick={() => handleDeleteUser(user)}
                              disabled={deletingUserId === user.id}
                              title={t('settings', 'deleteUser', 'Delete user')}
                              aria-label={t('settings', 'deleteUser', 'Delete user')}
                              className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!usersLoading && users.length > 0 && (
              <p className="text-xs text-slate-500 mt-4">{t('settings', 'showingUsers')} {users.length} {t('settings', 'of')} {users.length} {t('settings', 'users')}</p>
            )}

            {/* Edit User Modal */}
            {editingUser && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4">
                <div className="bg-white p-6 rounded-lg w-full max-w-md shadow-xl">
                  <h3 className="text-lg font-bold mb-4 text-slate-900">{t('settings', 'editUser')}</h3>
                  <form onSubmit={handleUpdateUser} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'name')}</label>
                      <input
                        type="text"
                        value={editingUser.name || ''}
                        onChange={(e) => setEditingUser({...editingUser, name: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'email')}</label>
                      <input
                        type="email"
                        value={editingUser.email || ''}
                        onChange={(e) => setEditingUser({...editingUser, email: e.target.value})}
                        onBlur={(e) => setEditingUser({...editingUser, email: e.target.value.trim().toLowerCase()})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'role')}</label>
                      <select
                        value={editingUser.role || ''}
                        onChange={(e) => setEditingUser({...editingUser, role: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none bg-white"
                        disabled={(session?.user as any)?.role !== 'SUPER_ADMIN'}
                      >
                        <option value="SUPER_ADMIN">{t('settings', 'superAdmin')}</option>
                        <option value="AGENT">{t('settings', 'agent')}</option>
                        <option value="BUSINESS_PARTNER">{t('settings', 'businessPartner')}</option>
                      </select>
                      {(session?.user as any)?.role !== 'SUPER_ADMIN' && (
                        <p className="text-xs text-slate-500 mt-1">Only Super Admin can change roles.</p>
                      )}
                    </div>
                    
                    <div className="pt-2">
                      <ImageUpload
                        label="Profile Avatar"
                        description="Upload a profile picture for the agent (square ratio)."
                        currentImage={editingUser.avatarUrl}
                        onImageCropped={(base64) => setEditingUser({ ...editingUser, avatarUrl: base64 })}
                        targetSize={200}
                        maxFileSize={2}
                      />
                    </div>
                    <div className="flex items-center gap-2 pt-2">
                      <input
                        type="checkbox"
                        id="isActive"
                        checked={editingUser.isActive || false}
                        onChange={(e) => setEditingUser({...editingUser, isActive: e.target.checked})}
                        disabled={!canToggleActive(editingUser)}
                        className="w-4 h-4 text-brand rounded focus:ring-brand"
                      />
                      <label htmlFor="isActive" className="text-sm font-medium text-slate-700">{t('settings', 'activeStatus')}</label>
                    </div>
                    {editingUser.tenant && (
                      <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 mt-4">
                        <p className="text-sm font-bold text-slate-800 mb-2">{t('settings', 'tenantDetails')}</p>
                        <div className="space-y-2">
                          <p className="text-xs text-slate-600">
                            <span className="font-medium">{t('settings', 'tenantId')}:</span>{' '}
                            <code className="bg-slate-200 px-1 rounded ml-1">{editingUser.tenantId}</code>
                          </p>
                          <p className="text-xs text-slate-600">
                            <span className="font-medium">Tenant Name:</span> {editingUser.tenant.name}
                          </p>
                        </div>
                        
                        <div className="mt-4 grid grid-cols-2 gap-3">
                          <div className="bg-white p-3 rounded border border-slate-200 text-center">
                            <p className="text-xs text-slate-500 font-medium uppercase tracking-wider mb-1">Human Agents</p>
                            <p className="font-bold text-xl text-brand">{editingUser.tenant._count?.users || 0}</p>
                          </div>
                          <div className="bg-white p-3 rounded border border-slate-200 text-center">
                            <p className="text-xs text-slate-500 font-medium uppercase tracking-wider mb-1">AI Flows</p>
                            <p className="font-bold text-xl text-purple-600">{editingUser.tenant._count?.flows || 0}</p>
                          </div>
                        </div>
                      </div>
                    )}
                    
                    <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => setEditingUser(null)}
                        className="px-4 py-2 text-slate-700 font-medium hover:bg-slate-100 rounded-lg transition-colors"
                      >
                        {t('settings', 'cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={isUpdatingUser}
                        className="px-4 py-2 bg-brand text-white font-medium rounded-lg hover:bg-brand-hover transition-colors disabled:opacity-50 flex items-center gap-2"
                      >
                        {isUpdatingUser ? t('settings', 'saving') : t('settings', 'saveChanges')}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Add User Modal */}
            {isAddingUser && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4">
                <div className="bg-white p-6 rounded-lg w-full max-w-md shadow-xl">
                  <h3 className="text-lg font-bold mb-4 text-slate-900">Add New User</h3>
                  <form onSubmit={handleCreateUser} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Name</label>
                      <input
                        type="text"
                        value={newUser.name}
                        onChange={(e) => setNewUser({...newUser, name: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                      <input
                        type="email"
                        value={newUser.email}
                        onChange={(e) => setNewUser({...newUser, email: e.target.value})}
                        onBlur={(e) => setNewUser({...newUser, email: e.target.value.trim().toLowerCase()})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'password')}</label>
                      <input
                        type="password"
                        value={newUser.password}
                        onChange={(e) => setNewUser({...newUser, password: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none"
                        required
                        minLength={8}
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'role')}</label>
                      <select
                        value={newUser.role}
                        onChange={(e) => setNewUser({...newUser, role: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none bg-white"
                        disabled={(session?.user as any)?.role !== 'SUPER_ADMIN'}
                      >
                        {(session?.user as any)?.role === 'SUPER_ADMIN' && <option value="SUPER_ADMIN">{t('settings', 'superAdmin')}</option>}
                        <option value="AGENT">{t('settings', 'agent')}</option>
                        <option value="BUSINESS_PARTNER">{t('settings', 'businessPartner')}</option>
                      </select>
                    </div>
                    {(session?.user as any)?.role === 'SUPER_ADMIN' && (
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'businessOwner')}</label>
                        <select
                          value={newUser.tenantId}
                          onChange={(e) => setNewUser({...newUser, tenantId: e.target.value})}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none bg-white"
                        >
                          <option value="">-- Leave empty (Not a specific agent) --</option>
                          {tenantsList.map((t) => (
                            <option key={t.id} value={t.id}>{t.name} (ID: {t.id.substring(0, 8)}...)</option>
                          ))}
                          {newUser.role === 'BUSINESS_PARTNER' && (
                            <option value="NEW">-- {t('settings', 'createNewBusiness')} --</option>
                          )}
                        </select>
                      </div>
                    )}
                    {newUser.tenantId === 'NEW' && (session?.user as any)?.role === 'SUPER_ADMIN' && (
                      <div className="pl-4 border-l-2 border-brand-light">
                        <label className="block text-sm font-medium text-slate-700 mb-1">{t('settings', 'newBusinessName')}</label>
                        <input
                          type="text"
                          value={newTenantName}
                          onChange={(e) => setNewTenantName(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand outline-none bg-brand-bg"
                          placeholder={`E.g. Business owned by ${newUser.name || 'User'}`}
                          required={newUser.tenantId === 'NEW'}
                        />
                      </div>
                    )}
                    <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => setIsAddingUser(false)}
                        className="px-4 py-2 text-slate-700 font-medium hover:bg-slate-100 rounded-lg transition-colors"
                      >
                        {t('settings', 'cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={isCreatingUser}
                        className="px-4 py-2 bg-brand text-white font-medium rounded-lg hover:bg-brand-hover transition-colors disabled:opacity-50 flex items-center gap-2"
                      >
                        {isCreatingUser ? t('settings', 'creating') : t('settings', 'createUser')}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Audit Logs Tab */}
        {activeTab === 'audit-logs' && isTabVisible('audit-logs') && (
          <div className="p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-6">{t('settings', 'auditLogsTitle')}</h2>

            {auditLoading ? (
              <div className="text-center py-8">
                <div className="inline-block w-8 h-8 border-4 border-slate-200 border-t-brand rounded-full animate-spin"></div>
                <p className="text-slate-600 mt-3">{t('settings', 'loadingAudit')}</p>
              </div>
            ) : auditError ? (
              <div role="alert" className="p-4 rounded-lg flex items-center gap-3 bg-red-50 text-red-800 border border-red-200">
                <AlertCircle size={20} />
                <span className="text-sm font-medium">{auditError}</span>
              </div>
            ) : auditLogs.length === 0 ? (
              <div className="text-center py-8 text-slate-500">
                <p>{t('settings', 'noAudit')}</p>
              </div>
            ) : (
              <div className="space-y-6 max-w-4xl">
                {auditLogs.map((log, index) => {
                  const actionColors: Record<string, { bg: string; text: string; dot: string }> = {
                    'LOGIN': { bg: 'bg-brand-bg', text: 'text-brand', dot: 'bg-brand' },
                    'LOGOUT': { bg: 'bg-slate-50', text: 'text-slate-900', dot: 'bg-slate-600' },
                    'PASSWORD_CHANGED': { bg: 'bg-yellow-50', text: 'text-yellow-900', dot: 'bg-yellow-600' },
                    'USER_CREATED': { bg: 'bg-green-50', text: 'text-green-900', dot: 'bg-green-600' },
                    'USER_UPDATED': { bg: 'bg-brand-bg', text: 'text-brand', dot: 'bg-brand' },
                    'USER_DELETED': { bg: 'bg-red-50', text: 'text-red-900', dot: 'bg-red-600' },
                    'ROLE_CHANGED': { bg: 'bg-purple-50', text: 'text-purple-900', dot: 'bg-purple-600' },
                    'STATUS_CHANGED': { bg: 'bg-orange-50', text: 'text-orange-900', dot: 'bg-orange-600' },
                    'DOCUMENT_UPLOADED': { bg: 'bg-emerald-50', text: 'text-emerald-900', dot: 'bg-emerald-600' },
                    'DOCUMENT_DELETED': { bg: 'bg-red-50', text: 'text-red-900', dot: 'bg-red-600' },
                    'AI_AGENT_CREATED': { bg: 'bg-indigo-50', text: 'text-indigo-900', dot: 'bg-indigo-600' },
                    'AI_AGENT_UPDATED': { bg: 'bg-brand-bg', text: 'text-brand', dot: 'bg-brand' },
                    'AI_AGENT_DELETED': { bg: 'bg-red-50', text: 'text-red-900', dot: 'bg-red-600' },
                    'DATA_IMPORTED': { bg: 'bg-teal-50', text: 'text-teal-900', dot: 'bg-teal-600' },
                    'DATA_EXPORTED': { bg: 'bg-cyan-50', text: 'text-cyan-900', dot: 'bg-cyan-600' },
                    'CHAT_MESSAGE_SENT': { bg: 'bg-fuchsia-50', text: 'text-fuchsia-900', dot: 'bg-fuchsia-600' },
                  };

                  const color = actionColors[log.action] || { bg: 'bg-slate-50', text: 'text-slate-900', dot: 'bg-slate-600' };

                  return (
                    <div key={log.id} className={`p-4 rounded-lg border border-slate-200 ${color.bg}`}>
                      <div className="flex gap-4">
                        <div className="flex flex-col items-center pt-1">
                          <div className={`w-3 h-3 rounded-full ${color.dot}`}></div>
                        </div>
                        <div className="flex-1">
                          <div className="flex items-center justify-between mb-1">
                            <p className={`font-bold text-sm ${color.text}`}>
                              {log.action.replace(/_/g, ' ')}
                            </p>
                            <span className="text-xs text-slate-600">
                              {new Date(log.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className={`text-sm ${color.text} opacity-75`}>
                            {log.user?.name || log.user?.email || 'System'} - {log.entityType}
                          </p>
                          {log.changes && Object.keys(log.changes).length > 0 && (
                            <div className="mt-2 text-xs text-slate-700 bg-white bg-opacity-50 p-2 rounded border border-slate-200">
                              <pre className="font-mono">{JSON.stringify(log.changes, null, 2)}</pre>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tenant Settings Tab */}
        {activeTab === 'tenant' && isTabVisible('tenant') && (
          <div className="p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-6">{t('settings', 'tabTenant')}</h2>

            {tenantLoading ? (
              <div className="text-center py-8">
                <div className="inline-block w-8 h-8 border-4 border-slate-200 border-t-brand rounded-full animate-spin"></div>
                <p className="text-slate-600 mt-3">Loading tenant settings...</p>
              </div>
            ) : !tenant ? (
              <div className="text-center py-8 text-slate-500">
                <p>No tenant configuration found</p>
              </div>
            ) : (
              <form onSubmit={handleTenantSave} className="max-w-2xl space-y-6">
                {/* Tenant Name */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Tenant Name
                  </label>
                  <input
                    type="text"
                    value={tenant.name || ''}
                    onChange={(e) => setTenant({ ...tenant, name: e.target.value })}
                    className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all"
                  />
                </div>

                {/* Tenant Primary Language */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    {t('settings', 'tenantLanguage', 'Tenant Primary Language')}
                  </label>
                  <p className="text-xs text-slate-500 mb-2">
                    {t('settings', 'tenantLanguageDesc', 'Select tenant primary language. Bot auto-replies, issue report forms, and mobile SDK will automatically use this language.')}
                  </p>
                  <select
                    value={visitorConfig?.language || 'en'}
                    onChange={(e) => {
                      const newLang = e.target.value;
                      const base = visitorConfig || getVisitorConfig({});
                      const isId = newLang.startsWith('id');
                      const currTitle = base.contactForm?.formTitle;
                      const isDefaultTitle =
                        !currTitle ||
                        currTitle === 'Contact Company / Report Issue' ||
                        currTitle === 'Hubungi Perusahaan / Laporan';
                      const isDefaultButton =
                        !base.contactForm?.buttonLabel ||
                        base.contactForm?.buttonLabel === 'Send Email to Company' ||
                        base.contactForm?.buttonLabel === 'Kirim Email ke Perusahaan';

                      setVisitorConfig({
                        ...base,
                        language: newLang,
                        contactForm: {
                          ...base.contactForm,
                          enabled: base.contactForm?.enabled ?? true,
                          formTitle: isDefaultTitle
                            ? isId
                              ? 'Hubungi Perusahaan / Laporan'
                              : 'Contact Company / Report Issue'
                            : currTitle,
                          buttonLabel: isDefaultButton
                            ? isId
                              ? 'Kirim Email ke Perusahaan'
                              : 'Send Email to Company'
                            : base.contactForm?.buttonLabel,
                          categories:
                            !base.contactForm?.categories ||
                            base.contactForm.categories.length === 0 ||
                            JSON.stringify(base.contactForm.categories) ===
                              JSON.stringify([
                                'Pertanyaan Umum',
                                'Layanan & Fasilitas',
                                'Kendala Teknis',
                                'Billing & Pembayaran',
                                'Kemitraan',
                                'Lainnya',
                              ]) ||
                            JSON.stringify(base.contactForm.categories) ===
                              JSON.stringify([
                                'General Inquiry',
                                'Services & Facilities',
                                'Technical Issue',
                                'Billing & Payment',
                                'Partnership',
                                'Other',
                              ])
                              ? isId
                                ? [
                                    'Pertanyaan Umum',
                                    'Layanan & Fasilitas',
                                    'Kendala Teknis',
                                    'Billing & Pembayaran',
                                    'Kemitraan',
                                    'Lainnya',
                                  ]
                                : [
                                    'General Inquiry',
                                    'Services & Facilities',
                                    'Technical Issue',
                                    'Billing & Payment',
                                    'Partnership',
                                    'Other',
                                  ]
                              : base.contactForm.categories,
                        },
                      });
                    }}
                    className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white text-sm"
                  >
                    <option value="en">English (Default)</option>
                    <option value="id">Bahasa Indonesia</option>
                  </select>
                </div>

                <div className="pt-6 border-t border-slate-200">
                  <h3 className="text-lg font-bold text-slate-800 mb-4">{t('settings', 'brandLogo', 'Brand Logo')}</h3>
                  <ImageUpload
                    label={t('settings', 'widgetBrandLogo', 'Widget Brand Logo')}
                    description={t('settings', 'widgetBrandLogoDesc', 'Upload your company logo. It will be cropped to a square and displayed in the widget header.')}
                    currentImage={tenant.themeBrandLogo}
                    onImageCropped={(base64) => setTenant({ ...tenant, themeBrandLogo: base64 })}
                    targetSize={256}
                    maxFileSize={2}
                  />
                </div>

                <div className="pt-6 border-t border-slate-200">
                  <h3 className="text-lg font-bold text-slate-800 mb-4">{t('settings', 'globalAiRules', 'Global AI Rules')}</h3>
                  
                  {/* Active AI Agent */}
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      {t('settings', 'activeAiAgent', 'Active AI Agent (Flow)')}
                    </label>
                    <p className="text-xs text-slate-500 mb-2">
                      {t('settings', 'activeAiAgentDesc', 'Select which AI Agent (Flow) will reply to incoming messages from users.')}
                    </p>
                    <select
                      value={tenant.activeFlowId || ''}
                      onChange={(e) => setTenant({ ...tenant, activeFlowId: e.target.value || null })}
                      className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white"
                    >
                      <option value="">{t('settings', 'useGlobalSettings', '-- Use global settings (Default) --')}</option>
                      {tenant?.flows?.map((flow: any) => (
                        <option key={flow.id} value={flow.id}>
                          {flow.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* AI System Prompt */}
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      {t('settings', 'globalAiSystemPrompt', 'Global AI System Prompt')}
                    </label>
                    <p className="text-xs text-slate-500 mb-2">
                      {t('settings', 'globalAiSystemPromptDesc', 'Global instructions for AI that apply to all agents in this tenant.')}
                    </p>
                    <textarea
                      value={tenant.aiSystemPrompt || ''}
                      onChange={(e) => setTenant({ ...tenant, aiSystemPrompt: e.target.value })}
                      rows={4}
                      className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all font-mono text-sm"
                      placeholder="You are a helpful assistant..."
                    />
                  </div>


                  {/* Human Handoff & Talk to CS Settings */}
                  <div className="p-4 border border-slate-200 rounded-xl bg-slate-50/60 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <Headphones className="w-4 h-4 text-brand" />
                          <label className="text-sm font-semibold text-slate-800">
                            {t('settings', 'humanHandoffTitle', 'Human Agent Support / Talk to CS')}
                          </label>
                        </div>
                        <p className="text-xs text-slate-500 max-w-xl">
                          {t('settings', 'humanHandoffDesc', 'Toggle to enable "Talk to Agent" option. Disable if live support is exclusively routed to official customer support email.')}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={tenant.humanHandoffEnabled ?? true}
                        onClick={() =>
                          setTenant({
                            ...tenant,
                            humanHandoffEnabled: !(tenant.humanHandoffEnabled ?? true),
                          })
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2 ${
                          (tenant.humanHandoffEnabled ?? true) ? 'bg-brand' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            (tenant.humanHandoffEnabled ?? true) ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Handoff Agent Queue - Visible if toggle ON */}
                    {(tenant.humanHandoffEnabled ?? true) && (
                      <div className="pt-2 border-t border-slate-200">
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {t('settings', 'defaultHandoffAgent', 'Default Handoff Agent (Human Queue)')}
                        </label>
                        <p className="text-xs text-slate-500 mb-2">
                          {t('settings', 'defaultHandoffAgentDesc', 'Who will be assigned (or named by AI) when users are transferred to human agent queue.')}
                        </p>
                        <select
                          value={tenant.handoffAgentId || ''}
                          onChange={(e) => setTenant({ ...tenant, handoffAgentId: e.target.value || null })}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white"
                        >
                          <option value="">{t('settings', 'noSpecificAgent', '-- No specific agent (General Queue) --')}</option>
                          {users.map((user) => (
                            <option key={user.id} value={user.id}>
                              {user.name || user.email} ({user.role})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Settings Form - Visible if toggle OFF (nonaktif) */}
                    {!(tenant.humanHandoffEnabled ?? true) && (
                      <div className="pt-4 border-t border-slate-200 space-y-4 animate-in fade-in duration-200">
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-brand" />
                          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            {t('settings', 'formFunnelSettings', 'Funnel Form & Issue Report Settings (When Agent is Disabled)')}
                          </h4>
                          <span className="text-[10px] bg-amber-100 text-amber-700 font-semibold px-2 py-0.5 rounded-full">
                            {t('settings', 'formFunnelMode', 'Funnel Form Mode')}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {t('settings', 'formFunnelDesc', 'Configure inquiry and issue collection form (funnel) displayed to users when human agent option is disabled.')}
                        </p>

                        {/* Fallback Email Input */}
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                              <Mail className="w-3.5 h-3.5 text-slate-500" />
                              {t('settings', 'defaultSupportEmail', 'Default Support Email (Report Destination)')}
                            </label>
                            <button
                              type="button"
                              onClick={() => setActiveTab('email-smtp')}
                              className="text-[11px] text-brand hover:underline font-semibold flex items-center gap-1"
                            >
                              {t('settings', 'configSmtpGateway', 'Configure SMTP / Azure Gateway →')}
                            </button>
                          </div>
                          <p className="text-xs text-slate-500 mb-2">
                            {t('settings', 'defaultSupportEmailDesc', 'Official company email address that receives issue reports from users.')}
                          </p>
                          <input
                            type="email"
                            value={tenant.fallbackEmail || ''}
                            onChange={(e) => setTenant({ ...tenant, fallbackEmail: e.target.value })}
                            placeholder="support@domain.com"
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white"
                          />
                        </div>

                        {/* Button Label & Modal Form Title */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              {t('settings', 'buttonLabel', 'Button Label')}
                            </label>
                            <input
                              type="text"
                              value={visitorConfig?.contactForm?.buttonLabel || ''}
                              onChange={(e) => {
                                const base = visitorConfig || getVisitorConfig({});
                                setVisitorConfig({
                                  ...base,
                                  contactForm: {
                                    ...base.contactForm,
                                    enabled: base.contactForm?.enabled ?? true,
                                    buttonLabel: e.target.value,
                                  },
                                });
                              }}
                              placeholder={t('settings', 'buttonLabelPlaceholder', 'Send Email to Company')}
                              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white"
                            />
                            <span className="text-[11px] text-slate-400 mt-1 block">
                              {t('settings', 'buttonLabelHint', 'Example: Send Email to Company / Contact via Email')}
                            </span>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              {t('settings', 'formTitle', 'Form Modal Title')}
                            </label>
                            <input
                              type="text"
                              value={visitorConfig?.contactForm?.formTitle || ''}
                              onChange={(e) => {
                                const base = visitorConfig || getVisitorConfig({});
                                setVisitorConfig({
                                  ...base,
                                  contactForm: {
                                    ...base.contactForm,
                                    enabled: base.contactForm?.enabled ?? true,
                                    formTitle: e.target.value,
                                  },
                                });
                              }}
                              placeholder={t('settings', 'formTitlePlaceholder', 'Contact Company / Report Issue')}
                              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white"
                            />
                            <span className="text-[11px] text-slate-400 mt-1 block">
                              {t('settings', 'formTitleHint', 'Example: Contact Company / Report Issue')}
                            </span>
                          </div>
                        </div>

                        {/* Kategori Masalah (Pilihan Dropdown) */}
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {t('settings', 'issueCategories', 'Issue Categories List (Comma-separated)')}
                          </label>
                          <p className="text-xs text-slate-500 mb-2">
                            {t('settings', 'issueCategoriesDesc', 'Category choices that will appear in user report funnel form.')}
                          </p>
                          <input
                            type="text"
                            value={(visitorConfig?.contactForm?.categories || []).join(', ')}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const cats = raw.split(',').map((s) => s.trim()).filter(Boolean);
                              const base = visitorConfig || getVisitorConfig({});
                              setVisitorConfig({
                                ...base,
                                contactForm: {
                                  ...base.contactForm,
                                  enabled: base.contactForm?.enabled ?? true,
                                  categories: cats,
                                },
                              });
                            }}
                            placeholder={t('settings', 'issueCategoriesPlaceholder', 'General Inquiry, Services & Facilities, Technical Issue, Billing & Payment, Partnership, Other')}
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white"
                          />
                        </div>

                        {/* Template Balasan Konfirmasi Bot (Auto-Reply) */}
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {t('settings', 'autoReplyTemplate', 'AI Confirmation Auto-Reply Template (Bot Auto-Reply)')}
                          </label>
                          <p className="text-xs text-slate-500 mb-2">
                            {t('settings', 'autoReplyTemplateDesc', 'Automatic confirmation message after form submission. Supported tags:')} <code className="bg-slate-200 px-1 py-0.5 rounded text-[11px] text-slate-800 font-mono">{"{name}"}</code>, <code className="bg-slate-200 px-1 py-0.5 rounded text-[11px] text-slate-800 font-mono">{"{category}"}</code>, <code className="bg-slate-200 px-1 py-0.5 rounded text-[11px] text-slate-800 font-mono">{"{company}"}</code>, <code className="bg-slate-200 px-1 py-0.5 rounded text-[11px] text-slate-800 font-mono">{"{email}"}</code>.
                          </p>
                          <textarea
                            rows={2}
                            value={visitorConfig?.contactForm?.autoReplyTemplate || ''}
                            onChange={(e) => {
                              const base = visitorConfig || getVisitorConfig({});
                              setVisitorConfig({
                                ...base,
                                contactForm: {
                                  ...base.contactForm,
                                  enabled: base.contactForm?.enabled ?? true,
                                  autoReplyTemplate: e.target.value,
                                },
                              });
                            }}
                            placeholder={t('settings', 'autoReplyPlaceholder', 'Thank you {name}! Your message and report regarding {category} has been forwarded to our team. We will follow up via email ({email}) shortly.')}
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent outline-none transition-all bg-white resize-none"
                          />
                        </div>

                        {/* In-App Form vs Direct Mailto Toggle */}
                        <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200 bg-white">
                          <div className="pr-4">
                            <span className="text-xs font-semibold text-slate-700 block">
                              {t('settings', 'inAppFormToggle', 'Use In-App Funnel Form')}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {t('settings', 'inAppFormToggleDesc', 'If enabled, users fill category and description directly inside widget/SDK. If disabled, clicking button opens email client (mailto).')}
                            </span>
                          </div>
                          <input
                            type="checkbox"
                            checked={visitorConfig?.contactForm?.enabled ?? true}
                            onChange={(e) => {
                              const base = visitorConfig || getVisitorConfig({});
                              setVisitorConfig({
                                ...base,
                                contactForm: {
                                  ...base.contactForm,
                                  enabled: e.target.checked,
                                },
                              });
                            }}
                            className="w-4 h-4 text-brand rounded border-slate-300 focus:ring-brand cursor-pointer"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-6 border-t border-slate-200">
                  <h3 className="text-lg font-bold text-slate-800 mb-4">Widget Appearance</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Brand Color</label>
                      <p className="text-xs text-slate-500 mb-2">Main color for Header and Buttons.</p>
                      <div className="flex gap-2">
                        <input 
                          type="color" 
                          value={tenant.themeBrandColor || '#801517'}
                          onChange={(e) => setTenant({...tenant, themeBrandColor: e.target.value})}
                          className="w-10 h-10 p-1 border border-slate-300 rounded cursor-pointer shrink-0 bg-white"
                        />
                        <input 
                          type="text" 
                          value={tenant.themeBrandColor || '#801517'}
                          onChange={(e) => setTenant({...tenant, themeBrandColor: e.target.value})}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none font-mono text-sm uppercase bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">User Bubble</label>
                      <p className="text-xs text-slate-500 mb-2">Chat bubble color for User.</p>
                      <div className="flex gap-2">
                        <input 
                          type="color" 
                          value={tenant.themeUserBubbleColor || '#801517'}
                          onChange={(e) => setTenant({...tenant, themeUserBubbleColor: e.target.value})}
                          className="w-10 h-10 p-1 border border-slate-300 rounded cursor-pointer shrink-0 bg-white"
                        />
                        <input 
                          type="text" 
                          value={tenant.themeUserBubbleColor || '#801517'}
                          onChange={(e) => setTenant({...tenant, themeUserBubbleColor: e.target.value})}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none font-mono text-sm uppercase bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Bot Bubble</label>
                      <p className="text-xs text-slate-500 mb-2">Chat bubble color for AI.</p>
                      <div className="flex gap-2">
                        <input 
                          type="color" 
                          value={tenant.themeBotBubbleColor || '#ffffff'}
                          onChange={(e) => setTenant({...tenant, themeBotBubbleColor: e.target.value})}
                          className="w-10 h-10 p-1 border border-slate-300 rounded cursor-pointer shrink-0 bg-white"
                        />
                        <input 
                          type="text" 
                          value={tenant.themeBotBubbleColor || '#ffffff'}
                          onChange={(e) => setTenant({...tenant, themeBotBubbleColor: e.target.value})}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none font-mono text-sm uppercase bg-white"
                        />
                      </div>
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Widget Position</label>
                      <p className="text-xs text-slate-500 mb-2">Float button position on the website.</p>
                      <select
                        value={tenant.widgetPosition || 'right'}
                        onChange={(e) => setTenant({...tenant, widgetPosition: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand bg-white"
                      >
                        <option value="right">Bottom Right</option>
                        <option value="left">Bottom Left</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Float Button Icon</label>
                      <p className="text-xs text-slate-500 mb-2">URL to custom icon (optional). E.g. https://domain.com/icon.png</p>
                      <input 
                        type="url" 
                        placeholder="https://"
                        value={tenant.widgetIconUrl || ''}
                        onChange={(e) => setTenant({...tenant, widgetIconUrl: e.target.value})}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand bg-white"
                      />
                    </div>
                  </div>
                </div>

                {/* Submit */}
                <div className="pt-4">
                  <button
                    type="submit"
                    disabled={tenantSaveLoading}
                    className="flex items-center gap-2 px-4 py-2.5 bg-brand text-white font-medium rounded-lg hover:bg-brand-hover transition-colors disabled:opacity-50"
                  >
                    <Save size={18} />
                    {tenantSaveLoading ? 'Saving...' : 'Save Settings'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Email & SMTP Settings Tab */}
        {activeTab === 'email-smtp' && isTabVisible('email-smtp') && (
          <div className="p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-6">{t('settings', 'emailSmtpTabTitle', 'Email & SMTP Settings')}</h2>

            {tenantLoading ? (
              <div className="text-center py-8">
                <div className="inline-block w-8 h-8 border-4 border-slate-200 border-t-brand rounded-full animate-spin"></div>
                <p className="text-slate-600 mt-3">{t('settings', 'loadingEmailConfig', 'Loading email settings...')}</p>
              </div>
            ) : visitorConfig && tenant && (
              <div className="max-w-4xl">
                <EmailSmtpConfigPanel
                  emailConfig={visitorConfig.emailConfig || DEFAULT_EMAIL_CONFIG}
                  fallbackEmail={tenant.fallbackEmail || ''}
                  onEmailConfigChange={(newEmailConfig) =>
                    setVisitorConfig({
                      ...visitorConfig,
                      emailConfig: newEmailConfig,
                    })
                  }
                  onFallbackEmailChange={(newEmail) =>
                    setTenant({
                      ...tenant,
                      fallbackEmail: newEmail,
                    })
                  }
                  onSave={async () => {
                    await handleTenantSave({ preventDefault: () => {} } as any);
                  }}
                  isSaving={tenantSaveLoading}
                />
              </div>
            )}
          </div>
        )}

        {/* Visitors Config Tab */}
        {activeTab === 'visitors-config' && isTabVisible('visitors-config') && (
          <div className="p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-6">Visitor Collection Settings</h2>
            
            {tenantLoading ? (
              <div className="text-center py-8">
                <div className="inline-block w-8 h-8 border-4 border-slate-200 border-t-brand rounded-full animate-spin"></div>
                <p className="text-slate-600 mt-3">Loading settings...</p>
              </div>
            ) : visitorConfig && (
              <div className="max-w-4xl">
                <VisitorConfigPanel 
                  config={visitorConfig} 
                  onChange={(newConfig) => setVisitorConfig(newConfig)} 
                />
                
                <div className="mt-8 pt-6 border-t border-slate-200">
                  <button
                    onClick={handleTenantSave}
                    disabled={tenantSaveLoading}
                    className="flex items-center gap-2 px-4 py-2.5 bg-brand text-white font-medium rounded-lg hover:bg-brand-hover transition-colors disabled:opacity-50"
                  >
                    <Save size={18} />
                    {tenantSaveLoading ? 'Saving...' : 'Save Configuration'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
