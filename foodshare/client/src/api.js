const BASE = import.meta.env.VITE_API_URL || '';

export const asset = (u) => (u && u.startsWith('/uploads') ? BASE + u : u);

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = localStorage.getItem('token');
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && !path.startsWith('/auth/')) {
    localStorage.removeItem('token');
    window.dispatchEvent(new Event('auth:expired'));
  }
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

export async function uploadPhoto(file) {
  const form = new FormData();
  form.append('photo', file);
  return (await api('/upload', { method: 'POST', form })).url;
}
