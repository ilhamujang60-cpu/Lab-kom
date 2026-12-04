const API_BASE_URL = window.LABKOM_API_URL || (
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  window.location.port !== '5000'
    ? 'http://localhost:5000/api'
    : '/api'
);

const LOGIN_PAGE = 'index.html';

async function apiRequest(endpoint, options = {}) {
  const token = localStorage.getItem('labkom_token');
  const isFormData = options.body instanceof FormData;

  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  const config = {
    method: options.method || 'GET',
    headers
  };

  if (options.body !== undefined && options.body !== null) {
    config.body = (isFormData || typeof options.body === 'string')
      ? options.body
      : JSON.stringify(options.body);
  }

  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;
  const response = await fetch(url, config);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(data.message || data.error || `Request gagal (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

function saveAuthSession(token, user) {
  if (token) localStorage.setItem('labkom_token', token);
  if (user) {
    const normalizedUser = {
      ...user,
      nama: user.nama_lengkap || user.nama || 'Mahasiswa',
      nama_lengkap: user.nama_lengkap || user.nama || 'Mahasiswa',
      role: String(user.role || 'mahasiswa').toLowerCase()
    };
    localStorage.setItem('labkom_user', JSON.stringify(normalizedUser));
  }
}

function getAuthSession() {
  try {
    const token = localStorage.getItem('labkom_token');
    const storageKeys = ['labkom_user', 'labkom_session', 'user'];

    for (const key of storageKeys) {
      const raw = JSON.parse(localStorage.getItem(key) || 'null');
      const user = raw && raw.user ? raw.user : raw;
      if (user && (user.nama_lengkap || user.nama || user.email || user.nim_nip)) {
        return { token, user };
      }
    }
    return { token: null, user: null };
  } catch (_) {
    return { token: null, user: null };
  }
}

function requireRole(expectedRole) {
  const session = getAuthSession();
  if (!session || !session.user) {
    if (!window.location.pathname.endsWith(LOGIN_PAGE)) {
      window.location.replace(LOGIN_PAGE);
    }
    return null;
  }

  const actualRole = String(session.user.role || 'mahasiswa').toLowerCase();
  const isUserRole = ['mahasiswa', 'dosen', 'member'].includes(actualRole);

  if (expectedRole) {
    const expected = String(expectedRole).toLowerCase();
    const isMatch = expected === 'admin'
      ? actualRole === 'admin'
      : isUserRole;

    if (!isMatch) {
      const target = actualRole === 'admin' ? 'admin.html' : 'dashboard.html';
      if (!window.location.pathname.endsWith(target)) {
        window.location.replace(target);
      }
      return null;
    }
  }

  return session;
}

function clearAuthSession() {
  localStorage.removeItem('labkom_token');
  localStorage.removeItem('labkom_user');
  localStorage.removeItem('labkom_session');
  localStorage.removeItem('user');
  if (!window.location.pathname.endsWith(LOGIN_PAGE)) {
    window.location.replace(LOGIN_PAGE);
  }
}