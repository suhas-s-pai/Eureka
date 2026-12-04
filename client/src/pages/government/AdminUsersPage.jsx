import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import GovShell from './GovShell';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';

const ALL_ROLES = [
  'citizen',
  'traffic_police',
  'government_admin',
  'department_officer',
  'field_inspector',
  'engineer',
  'maintenance_supervisor',
  'contractor',
  'auditor',
];

export default function AdminUsersPage() {
  const toast = useToast();
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [form, setForm] = useState({
    email: '',
    password: '',
    full_name: '',
    role: 'department_officer',
    department_id: '',
  });

  const load = () => {
    api.get('/admin/users').then((res) => setUsers(res.data.data.users || []));
    api.get('/reference/departments').then((res) => setDepartments(res.data.data.departments || []));
  };

  useEffect(load, []);

  const createOfficial = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/users', {
        ...form,
        department_id: form.department_id || null,
      });
      toast.success('Official account provisioned');
      setForm({ email: '', password: '', full_name: '', role: 'department_officer', department_id: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleStatus = async (user) => {
    const next = user.account_status === 'active' ? 'deactivated' : 'active';
    await api.patch(`/admin/users/${user.id}`, { account_status: next });
    toast.info(`Account ${next}`);
    load();
  };

  return (
    <GovShell
      title="Government User & Role Provisioning"
      subtitle="Only administrators can provision official roles; citizens cannot self-escalate"
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={createOfficial} className="card space-y-3 p-5">
          <h3 className="text-base font-semibold text-charcoal">Provision Official Account</h3>
          <input
            type="text"
            required
            placeholder="Full Name"
            className="input-field"
            value={form.full_name}
            onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
          />
          <input
            type="email"
            required
            placeholder="Official Email"
            className="input-field"
            value={form.email}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          />
          <input
            type="password"
            required
            minLength={8}
            placeholder="Temporary Password (min 8 chars)"
            className="input-field"
            value={form.password}
            onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
          />
          <select
            className="input-field"
            value={form.role}
            onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
          >
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <select
            className="input-field"
            value={form.department_id}
            onChange={(e) => setForm((f) => ({ ...f, department_id: e.target.value }))}
          >
            <option value="">No specific department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <button type="submit" className="btn-primary w-full">
            <UserPlus className="h-4 w-4" />
            Create Official Account
          </button>
        </form>

        <div className="card overflow-hidden lg:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-stone-200 bg-stone-50 font-semibold uppercase text-stone-600">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-charcoal">{u.full_name}</p>
                      <p className="text-stone-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-3 capitalize">{u.role.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-3">{u.department?.code || '—'}</td>
                    <td className="px-4 py-3 capitalize">{u.account_status}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleStatus(u)}
                        className="rounded border border-stone-200 px-2.5 py-1 font-medium hover:bg-stone-100"
                      >
                        {u.account_status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </GovShell>
  );
}
