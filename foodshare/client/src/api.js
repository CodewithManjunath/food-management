import { requireSupabase } from './supabase.js';

export const asset = (u) => u;

export async function api(path, { method = 'GET', body, form } = {}) {
  if (form) {
    throw new Error('Photo uploads must use uploadPhoto.');
  }
  const client = requireSupabase();
  const { data: { session }, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw sessionError;
  const headers = {};
  if (session) headers.Authorization = `Bearer ${session.access_token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && session) {
    await client.auth.signOut();
  }
  if (!response.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

export async function uploadPhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Only JPG, PNG or WEBP images are allowed.');
  }
  if (file.size > 3 * 1024 * 1024) {
    throw new Error('Images must be 3 MB or smaller.');
  }

  const client = requireSupabase();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  if (!user) throw new Error('Please log in to upload a photo.');

  const extension = file.type.split('/')[1].replace('jpeg', 'jpg');
  const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
  const { error } = await client.storage.from('food-uploads').upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;

  return client.storage.from('food-uploads').getPublicUrl(path).data.publicUrl;
}
